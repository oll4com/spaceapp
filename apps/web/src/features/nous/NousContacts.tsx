import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { NOUS_CONTACT_CATEGORIES, type NousContactAddress, type NousContactCategory, type NousContactCompany, type NousContactCompanyView, type NousContactMessage,
  type NousContactsListing, type NousContactSource } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { formatAppDateTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockSearch, DockState, useDockConfirm } from "../dock-kit/DockKit.js";
import type { MailThreadRef } from "../mail-copilot-pane/MailThreadDialog.js";
import { ArrowLeft, ChevronRight, Mail, Pin, PinOff, Plus, RefreshCw } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { startVisiblePoll } from "../../use-pane-polling.js";

/**
 * Contacts (operator 3/12, nous_msg:928678b24d964c59ac46a899, plan clipboard:D-VJNPQKyV41): the companies we had mail with, then a company's
 * addresses (automatic senders apart), then the mail exchanged with one address newest first; a mail opens in the same preview as the bell's.
 * Space only reads the mailboxes; pinning, notes, domains and manual entries are the operator's.
 */
const MailThreadDialog = lazy(() => import("../mail-copilot-pane/MailThreadDialog.js").then((module) => ({ default: module.MailThreadDialog })));
type T = (text: string, vars?: Record<string, string | number>) => string;
type View = { kind: "list" } | { kind: "company"; id: string } | { kind: "address"; companyId: string; address: NousContactAddress };
const POLL_MS = 60_000;
/** While the first read of the mailboxes runs, the list fills in as companies arrive. */
const CATCH_UP_POLL_MS = 5_000;
export const CONTACT_CATEGORIES: Record<NousContactCategory, string> = { AI_PROVIDER: "AI provider", CLOUD: "Cloud", INVESTOR: "Investor", PROGRAM: "Program",
  CUSTOMER: "Customer", VENDOR: "Vendor", OTHER: "Other" };
const SOURCES: Record<NousContactSource, string> = { MAIL: "Found in mail", PROGRAMS: "From Startup programs", INVESTORS: "From Investors", MANUAL: "Added by you" };
const failure = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const when = (iso: string | null) => (iso ? formatAppDateTime(iso) : null);
const who = (address: NousContactAddress) => (address.name ? `${address.name} <${address.address}>` : address.address);

export function NousContacts({ active }: { active: boolean }) {
  const language = useUiLanguage();
  const t: T = (text, vars) => uiText(language, text, vars);
  const [view, setView] = useState<View>({ kind: "list" });
  const [mail, setMail] = useState<MailThreadRef | null>(null);
  const { confirm, confirmDialog } = useDockConfirm();
  return (
    <div className="nous-decisions nous-programs nous-contacts">
      {view.kind === "list" ? <CompanyList active={active} t={t} onOpen={(id) => setView({ kind: "company", id })} />
        : view.kind === "company" ? <CompanyView id={view.id} t={t} confirm={confirm} onBack={() => setView({ kind: "list" })} onGone={() => setView({ kind: "list" })}
          onOpen={(address) => setView({ kind: "address", companyId: view.id, address })} />
        : <AddressView initial={view.address} t={t} onBack={() => setView({ kind: "company", id: view.companyId })}
          onOpenMail={(message) => setMail({ paneId: undefined, account: message.account, threadId: message.threadId, title: message.subject || t("(no subject)") })} />}
      {mail ? <Suspense fallback={null}><MailThreadDialog key={`${mail.account} ${mail.threadId}`} mail={mail} onClose={() => setMail(null)} /></Suspense> : null}
      {confirmDialog}
    </div>
  );
}

function CompanyList({ active, t, onOpen }: { active: boolean; t: T; onOpen(id: string): void }) {
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<NousContactCategory | "">("");
  const [adding, setAdding] = useState(false);
  const filtered = Boolean(query.trim() || category);
  const [listing, setListing] = useKeptState<NousContactsListing>(filtered ? null : "contacts");
  const asked = useRef(0);
  const load = useCallback(async () => {
    const ask = ++asked.current;
    try {
      const next = await api.nousContacts({ q: query.trim(), ...(category ? { category } : {}) });
      if (ask === asked.current) { setListing(next); setError(null); }
    } catch (problem) { if (ask === asked.current) setError(failure(problem, "Contacts could not be loaded.")); }
  }, [query, category, setListing]);
  const catchingUp = Boolean(listing && (listing.sync.running || listing.sync.accounts.some((account) => account.catchingUp)));
  useEffect(() => {
    if (!active) return;
    const first = window.setTimeout(() => void load(), filtered ? 250 : 0);
    const stopPoll = startVisiblePoll(() => void load(), catchingUp ? CATCH_UP_POLL_MS : POLL_MS);
    return () => { window.clearTimeout(first); stopPoll(); };
  }, [active, load, catchingUp, filtered]);

  if (error && !listing) return <><p role="alert">{t(error)}</p><DockButton onClick={() => void load()}>{t("Retry")}</DockButton></>;
  if (!listing) return <DockState kind="loading" title={t("Loading contacts")} />;
  return (
    <>
      <SyncLine sync={listing.sync} t={t} onSync={async () => { await api.syncNousContacts().catch(() => undefined); await load(); }} />
      <div className="nous-programs-tools">
        <DockSearch value={query} onChange={setQuery} label={t("Search companies, domains and people")} />
        <select className="dock-kit-select" aria-label={t("Category")} value={category} onChange={(event) => setCategory(event.currentTarget.value as NousContactCategory | "")}>
          <option value="">{t("All categories")}</option>
          {NOUS_CONTACT_CATEGORIES.map((id) => <option key={id} value={id}>{t(CONTACT_CATEGORIES[id])}</option>)}
        </select>
        <DockButton icon={Plus} aria-expanded={adding} onClick={() => setAdding((open) => !open)}>{t("Add company")}</DockButton>
      </div>
      {adding ? <AddCompany t={t} onAdded={(company) => { setAdding(false); onOpen(company.id); }} /> : null}
      {listing.companies.length ? <ul className="nous-contacts-list">
        {listing.companies.map((company) => <CompanyRow key={company.id} company={company} t={t} onOpen={() => onOpen(company.id)} />)}
      </ul> : filtered ? <p className="nous-programs-none">{t("No company matches.")}</p>
        : <DockState kind="empty" icon={Mail} title={t("No contacts yet")} detail={t("Companies appear here from the mail you sent on the connected Gmail accounts, and from Startup programs and Investors.")} />}
    </>
  );
}

function SyncLine({ sync, t, onSync }: { sync: NousContactsListing["sync"]; t: T; onSync(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const last = sync.accounts.map((account) => account.lastSyncedAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const failed = sync.accounts.filter((account) => account.error);
  const catching = sync.accounts.some((account) => account.catchingUp);
  return (
    <div className="nous-contacts-sync">
      <p className="nous-programs-total" aria-live="polite">
        {!sync.accounts.length ? t("No Gmail account is connected for reading.")
          : sync.running || catching ? t("Reading {count} mailboxes… companies appear as they are found.", { count: sync.accounts.length })
          : last ? t("{count} mailboxes read, last {date}", { count: sync.accounts.length, date: formatAppDateTime(last) }) : t("{count} mailboxes, not read yet", { count: sync.accounts.length })}
        {failed.map((account) => <span key={account.account} className="nous-contacts-sync-error">{account.error!.includes(account.account) ? account.error : `${account.account}: ${account.error}`}</span>)}
      </p>
      <DockButton icon={RefreshCw} busy={busy || sync.running} disabled={busy || sync.running || !sync.accounts.length} onClick={async () => { setBusy(true); try { await onSync(); } finally { setBusy(false); } }}>
        {t("Refresh")}</DockButton>
    </div>
  );
}

function CompanyRow({ company, t, onOpen }: { company: NousContactCompany; t: T; onOpen(): void }) {
  return (
    <li className="nous-program">
      <button type="button" className="nous-program-head" onClick={onOpen}>
        <span className="nous-contacts-avatar" aria-hidden="true">{[...company.name][0]}</span>
        <span className="nous-program-name">{company.pinned ? <Pin className="nous-contacts-pin" aria-label={t("Pinned")} /> : null}{company.name}
          <small>{company.domains.slice(0, 3).join(", ")}{company.domains.length > 3 ? ` +${company.domains.length - 3}` : ""}</small></span>
        <span className="nous-program-tag">{t(CONTACT_CATEGORIES[company.category])}</span>
        <span className="nous-contacts-counts">{t("{people} people · {in} in · {out} sent", { people: company.people, in: company.messagesIn, out: company.messagesOut })}</span>
        {company.lastAt ? <span className="nous-program-next">{formatAppDateTime(company.lastAt)}</span> : null}
        <span className="nous-program-chevron" aria-hidden="true"><ChevronRight /></span>
      </button>
    </li>
  );
}

function AddCompany({ t, onAdded }: { t: T; onAdded(company: NousContactCompany): void }) {
  const [name, setName] = useState("");
  const [domains, setDomains] = useState("");
  const [category, setCategory] = useState<NousContactCategory>("OTHER");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      onAdded((await api.createNousContactCompany({ name: name.trim(), domains: domains.split(/[\s,]+/).filter(Boolean), category })).company);
    } catch (problem) { setError(failure(problem, "The company could not be added.")); } finally { setBusy(false); }
  };
  return (
    <form className="nous-contacts-form" onSubmit={(event) => void submit(event)}>
      <label>{t("Company name")}<input value={name} required maxLength={160} onChange={(event) => setName(event.target.value)} /></label>
      <label>{t("Domains (comma separated)")}<input value={domains} placeholder="example.com" onChange={(event) => setDomains(event.target.value)} /></label>
      <label>{t("Category")}<select className="dock-kit-select" value={category} onChange={(event) => setCategory(event.currentTarget.value as NousContactCategory)}>
        {NOUS_CONTACT_CATEGORIES.map((id) => <option key={id} value={id}>{t(CONTACT_CATEGORIES[id])}</option>)}</select></label>
      {error ? <p role="alert" className="nous-contacts-error">{t(error)}</p> : null}
      <DockButton type="submit" tone="primary" busy={busy} disabled={busy || !name.trim()}>{t("Add company")}</DockButton>
    </form>
  );
}

function CompanyView({ id, t, confirm, onBack, onGone, onOpen }: { id: string; t: T; confirm(options: { title: string; message?: string; confirmLabel?: string }): Promise<boolean>;
  onBack(): void; onGone(): void; onOpen(address: NousContactAddress): void }) {
  const [data, setData] = useKeptState<NousContactCompanyView>(`contacts.company.${id}`);
  const [others, setOthers] = useState<NousContactCompany[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // null: not edited, so the box shows the saved note, also from the kept copy.
  const [edited, setNote] = useState<string | null>(null);
  const note = edited ?? data?.company.note ?? "";
  const [domain, setDomain] = useState("");
  const [mergeFrom, setMergeFrom] = useState("");
  const [person, setPerson] = useState({ address: "", name: "", role: "" });
  const gone = useRef(onGone);
  gone.current = onGone;
  const load = useCallback(async () => {
    try {
      const next = await api.nousContactCompany(id);
      setData(next); setError(null);
    } catch (problem) {
      if ((problem as { status?: number }).status === 404) gone.current(); else setError(failure(problem, "The company could not be loaded."));
    }
  }, [id, setData]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void api.nousContacts().then((listing) => setOthers(listing.companies.filter((company) => company.id !== id))).catch(() => undefined); }, [id]);
  const act = async (work: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    try { await work(); await load(); setNote(null); } catch (problem) { setError(failure(problem, fallback)); } finally { setBusy(false); }
  };
  if (!data) return <>
    <DockButton icon={ArrowLeft} onClick={onBack}>{t("Companies")}</DockButton>
    {error ? <p role="alert">{t(error)}</p> : <DockState kind="loading" title={t("Loading the company")} />}
  </>;
  const { company, addresses } = data;
  const people = addresses.filter((address) => !address.automatic);
  const automatic = addresses.filter((address) => address.automatic);
  return (
    <>
      <div className="nous-contacts-head">
        <DockButton icon={ArrowLeft} onClick={onBack}>{t("Companies")}</DockButton>
        <h3>{company.name}</h3>
        <DockButton icon={company.pinned ? PinOff : Pin} aria-pressed={company.pinned} disabled={busy}
          onClick={() => void act(() => api.patchNousContactCompany(company.id, { pinned: !company.pinned }), "The company could not be pinned.")}>{t(company.pinned ? "Unpin" : "Pin")}</DockButton>
      </div>
      <p className="nous-programs-total">{t(SOURCES[company.source])} · {company.domains.join(", ") || t("no domain")}
        {company.lastAt ? <> · {t("last mail {date}", { date: formatAppDateTime(company.lastAt) })}</> : null}</p>
      {error ? <p role="alert" className="nous-contacts-error">{t(error)}</p> : null}
      <section className="nous-contacts-section" aria-label={t("People")}>
        <h4>{t("People")} <span>{people.length}</span></h4>
        {people.length ? <ul className="nous-contacts-list">{people.map((address) => <AddressRow key={address.address} address={address} t={t} onOpen={() => onOpen(address)} />)}</ul>
          : <p className="nous-programs-none">{t("No person yet: only automatic senders wrote from this company.")}</p>}
      </section>
      {automatic.length ? <details className="nous-report-section nous-contacts-automatic">
        <summary>{t("Automatic")} <span>{automatic.length}</span></summary>
        <ul className="nous-contacts-list">{automatic.map((address) => <AddressRow key={address.address} address={address} t={t} onOpen={() => onOpen(address)} />)}</ul>
      </details> : null}
      <details className="nous-report-section">
        <summary>{t("Edit company")}</summary>
        <div className="nous-contacts-form">
          <label>{t("Category")}<select className="dock-kit-select" value={company.category} disabled={busy}
            onChange={(event) => { const category = event.currentTarget.value as NousContactCategory; void act(() => api.patchNousContactCompany(company.id, { category }), "The category could not be saved."); }}>
            {NOUS_CONTACT_CATEGORIES.map((category) => <option key={category} value={category}>{t(CONTACT_CATEGORIES[category])}</option>)}</select></label>
          <label>{t("Note")}<textarea value={note} rows={3} maxLength={4_000} onChange={(event) => setNote(event.target.value)} /></label>
          <DockButton disabled={busy || note === (company.note ?? "")}
            onClick={() => void act(() => api.patchNousContactCompany(company.id, { note: note.trim() || null }), "The note could not be saved.")}>{t("Save note")}</DockButton>
          <form className="nous-contacts-inline" onSubmit={(event) => { event.preventDefault(); void act(async () => { await api.addNousContactDomain(company.id, domain); setDomain(""); }, "The domain could not be added."); }}>
            <label>{t("Add a domain")}<input value={domain} placeholder="mail.example.com" onChange={(event) => setDomain(event.target.value)} /></label>
            <DockButton type="submit" icon={Plus} disabled={busy || !domain.trim()}>{t("Add")}</DockButton>
          </form>
          {others.length ? <div className="nous-contacts-inline">
            <label>{t("Merge another company into this one")}<select className="dock-kit-select" value={mergeFrom} onChange={(event) => setMergeFrom(event.currentTarget.value)}>
              <option value="">{t("Choose a company")}</option>
              {others.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}</select></label>
            <DockButton disabled={busy || !mergeFrom} onClick={async () => {
              const from = others.find((other) => other.id === mergeFrom);
              if (!from || !(await confirm({ title: t("Merge {from} into {into}?", { from: from.name, into: company.name }),
                message: t("Its domains, addresses and note move here and {from} leaves the list.", { from: from.name }), confirmLabel: t("Merge") }))) return;
              await act(async () => { await api.mergeNousContactCompany(company.id, from.id); setMergeFrom(""); setOthers((list) => list.filter((other) => other.id !== from.id)); },
                "The companies could not be merged.");
            }}>{t("Merge")}</DockButton>
          </div> : null}
          <form className="nous-contacts-inline" onSubmit={(event) => {
            event.preventDefault();
            void act(async () => {
              await api.addNousContactAddress({ address: person.address, name: person.name.trim() || null, role: person.role.trim() || null, companyId: company.id });
              setPerson({ address: "", name: "", role: "" });
            }, "The contact could not be added.");
          }}>
            <label>{t("Add a contact")}<input type="email" value={person.address} placeholder="name@example.com" onChange={(event) => setPerson({ ...person, address: event.target.value })} /></label>
            <label>{t("Name")}<input value={person.name} maxLength={160} onChange={(event) => setPerson({ ...person, name: event.target.value })} /></label>
            <label>{t("Role")}<input value={person.role} maxLength={160} onChange={(event) => setPerson({ ...person, role: event.target.value })} /></label>
            <DockButton type="submit" icon={Plus} disabled={busy || !person.address.trim()}>{t("Add")}</DockButton>
          </form>
        </div>
      </details>
    </>
  );
}

function AddressRow({ address, t, onOpen }: { address: NousContactAddress; t: T; onOpen(): void }) {
  return (
    <li className="nous-program">
      <button type="button" className="nous-program-head" onClick={onOpen}>
        <span className="nous-contacts-avatar" aria-hidden="true">{[...(address.name ?? address.address)][0]}</span>
        <span className="nous-program-name">{address.name ?? address.address}{address.name ? <small>{address.address}</small> : null}
          {address.role ? <small>{address.role}</small> : null}</span>
        <span className="nous-contacts-counts">{t("{in} in · {out} sent", { in: address.messagesIn, out: address.messagesOut })}</span>
        {address.lastAt ? <span className="nous-program-next">{formatAppDateTime(address.lastAt)}</span> : null}
        <span className="nous-program-chevron" aria-hidden="true"><ChevronRight /></span>
      </button>
    </li>
  );
}

function AddressView({ initial, t, onBack, onOpenMail }: { initial: NousContactAddress; t: T; onBack(): void; onOpenMail(message: NousContactMessage): void }) {
  const address = initial.address;
  const [messages, setMessages] = useKeptState<NousContactMessage[]>(`contacts.mail.${address}`);
  const [next, setNext] = useState<string | null>(null);
  const [info, setInfo] = useState<NousContactAddress>(initial);
  const [note, setNote] = useState(initial.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const page = useCallback(async (before?: string) => {
    setBusy(true);
    try {
      const result = await api.nousContactMessages(address, before);
      setMessages((current) => (before && current ? [...current, ...result.messages] : result.messages));
      setNext(result.next); setError(null);
    } catch (problem) { setError(failure(problem, "The mail could not be loaded.")); } finally { setBusy(false); }
  }, [address, setMessages]);
  useEffect(() => { void page(); }, [page]);
  return (
    <>
      <div className="nous-contacts-head">
        <DockButton icon={ArrowLeft} onClick={onBack}>{t("Company")}</DockButton>
        <h3>{who(info)}</h3>
      </div>
      <p className="nous-programs-total">{[info.role, info.automatic ? t("Automatic sender") : null, info.manual ? t("Added by you") : null,
        t("{in} in · {out} sent", { in: info.messagesIn, out: info.messagesOut }), info.firstAt ? t("first mail {date}", { date: when(info.firstAt) ?? "" }) : null].filter(Boolean).join(" · ")}</p>
      {error ? <p role="alert" className="nous-contacts-error">{t(error)}</p> : null}
      {messages === null ? <DockState kind="loading" title={t("Loading the mail")} /> : messages.length ? (
        <ol className="nous-program-mails nous-contacts-mails">
          {messages.map((message) => (
            <li key={`${message.account} ${message.messageId}`} className={message.direction === "OUT" ? "is-sent" : "is-received"}>
              <button type="button" className="nous-contacts-mail" onClick={() => onOpenMail(message)}>
                <span className="nous-program-mail-when">{formatAppDateTime(message.sentAt)} · {t(message.direction === "OUT" ? "Sent" : "Received")} · {message.account}</span>
                <span className="nous-program-mail-subject">{message.subject || t("(no subject)")}</span>
                <span className="nous-program-mail-who">{message.from}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="nous-programs-none">{t("No mail with this address yet.")}</p>}
      {next ? <DockButton busy={busy} disabled={busy} onClick={() => void page(next)}>{t("Load older mail")}</DockButton> : null}
      <details className="nous-report-section">
        <summary>{t("Note")}</summary>
        <div className="nous-contacts-form">
          <textarea value={note} rows={3} maxLength={4_000} aria-label={t("Note")} onChange={(event) => setNote(event.target.value)} />
          <DockButton disabled={busy || note === (info.note ?? "")} onClick={async () => {
            setBusy(true);
            try { setInfo((await api.patchNousContactAddress({ address, note: note.trim() || null })).address); } catch (problem) { setError(failure(problem, "The note could not be saved.")); } finally { setBusy(false); }
          }}>{t("Save note")}</DockButton>
        </div>
      </details>
    </>
  );
}
