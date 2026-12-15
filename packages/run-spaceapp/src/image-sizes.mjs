// Install-time download size: which images a profile pulls (compose profiles decide) and how large they are on the
// registry. Best effort: any failure returns null and the install simply pulls without an estimate.
const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json", "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json", "application/vnd.docker.distribution.manifest.v2+json"
].join(",");
const DOCKER_ARCH = { x64: "amd64", arm64: "arm64" };
// shortcut: assumes a 100 Mbit/s link for the time hint, upgrade when the launcher measures real throughput.
const ASSUMED_BYTES_PER_SECOND = 12.5e6;

/** Image references the compose file starts for `profiles` (services without a profile always run). */
export function activeImages(composeText, envText, profiles) {
  const env = Object.fromEntries(String(envText).split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const refs = new Set();
  let image = null;
  let wanted = true;
  const flush = () => { if (image && wanted) refs.add(image.replace(/\$\{(\w+)(?::-[^}]*)?\}/g, (_, name) => env[name] ?? "")); image = null; wanted = true; };
  for (const line of String(composeText).split("\n")) {
    if (/^  [\w-]+:\s*$/.test(line) || /^\S/.test(line)) flush();
    const found = /^    image:\s*(\S+)/.exec(line);
    if (found) image = found[1];
    const listed = /^    profiles:\s*\[(.*)\]/.exec(line);
    if (listed) wanted = listed[1].split(",").map((p) => p.trim().replace(/"/g, "")).some((p) => profiles.includes(p));
  }
  flush();
  return [...refs];
}

function parseRef(ref) {
  const [name, digest] = ref.split("@");
  const slash = name.indexOf("/");
  const first = name.slice(0, slash);
  const hasHost = slash > 0 && /[.:]/.test(first);
  const host = hasHost ? first : "registry-1.docker.io";
  let path = hasHost ? name.slice(slash + 1) : name;
  const colon = path.lastIndexOf(":");
  const tag = colon > -1 ? path.slice(colon + 1) : "latest";
  if (colon > -1) path = path.slice(0, colon);
  if (host === "registry-1.docker.io" && !path.includes("/")) path = `library/${path}`;
  return { host, path, reference: digest ?? tag };
}

/** Compressed layer sizes (digest -> bytes) of one image for `arch`, from the registry manifests. */
export async function imageLayers(ref, request, arch) {
  const { host, path, reference } = parseRef(ref);
  let token = null;
  const get = async (target) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await request(`https://${host}/v2/${path}/manifests/${target}`, {
        headers: { accept: MANIFEST_TYPES, ...(token ? { authorization: `Bearer ${token}` } : {}) }
      });
      if (response.status === 401 && !token) {
        const challenge = /realm="([^"]+)".*?service="([^"]+)"/.exec(response.headers.get("www-authenticate") ?? "");
        if (!challenge) throw new Error("no registry token realm");
        const url = new URL(challenge[1]);
        url.searchParams.set("service", challenge[2]);
        url.searchParams.set("scope", `repository:${path}:pull`);
        token = (await (await request(url.href)).json()).token;
        continue;
      }
      if (!response.ok) throw new Error(`registry answered ${response.status}`);
      return response.json();
    }
    throw new Error("registry refused the token");
  };
  let manifest = await get(reference);
  if (Array.isArray(manifest.manifests)) {
    const entry = manifest.manifests.find((m) => m.platform?.os === "linux" && m.platform?.architecture === (DOCKER_ARCH[arch] ?? arch));
    if (!entry) throw new Error(`no linux/${arch} image`);
    manifest = await get(entry.digest);
  }
  return Object.fromEntries([manifest.config, ...manifest.layers].filter(Boolean).map((l) => [l.digest, l.size]));
}

/** `{ total, perImage }` in bytes (shared layers counted once), or null when the registry cannot be read. */
export async function downloadSize(refs, request, arch) {
  try {
    const all = {};
    const perImage = {};
    for (const ref of refs) {
      const layers = await imageLayers(ref, request, arch);
      perImage[ref] = Object.values(layers).reduce((a, b) => a + b, 0);
      Object.assign(all, layers);
    }
    return { total: Object.values(all).reduce((a, b) => a + b, 0), perImage };
  } catch {
    return null;
  }
}

export function downloadSummary(size) {
  const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;
  const minutes = Math.max(1, Math.round(size.total / ASSUMED_BYTES_PER_SECOND / 60));
  return `Downloading ${Object.keys(size.perImage).length} images, about ${gb(size.total)} in total (roughly ${minutes} min at 100 Mbit/s). Docker shows each layer below.\n`;
}
