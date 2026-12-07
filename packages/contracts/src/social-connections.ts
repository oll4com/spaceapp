import { z } from "zod";

/**
 * Nous Cloud Connections (plan clipboard:pYBMqb_11b-v): the social networks a box connects with one consent each.
 * META is one Facebook login for Facebook Pages and Instagram; BLUESKY signs in with an app password; MASTODON per instance.
 */
export const SOCIAL_NETWORKS = ["X", "LINKEDIN", "META", "THREADS", "YOUTUBE", "TIKTOK", "REDDIT", "BLUESKY", "MASTODON"] as const;
export const socialNetworkSchema = z.enum(SOCIAL_NETWORKS);
export type SocialNetwork = z.infer<typeof socialNetworkSchema>;
export const SOCIAL_NETWORK_LABELS: Record<SocialNetwork, string> = {
  X: "X", LINKEDIN: "LinkedIn", META: "Facebook + Instagram", THREADS: "Threads", YOUTUBE: "YouTube", TIKTOK: "TikTok", REDDIT: "Reddit",
  BLUESKY: "Bluesky", MASTODON: "Mastodon"
};
/** A Mastodon instance host: letters, digits, dots and dashes with a dot; never an IP or a port (the server calls it). */
export const socialInstanceSchema = z.string().trim().toLowerCase().max(253)
  .regex(/^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)+$/, "Give the instance's host name, such as mastodon.social.")
  .refine((host) => !/^[0-9.]+$/.test(host) && !host.endsWith(".local") && !host.endsWith(".internal"), "Give a public instance host name.");
export const socialConnectionSchema = z.object({
  connectionId: z.string().regex(/^social:[a-f0-9]{32}$/),
  network: socialNetworkSchema,
  handle: z.string(),
  instance: z.string().nullable(),
  connectedAt: z.iso.datetime()
}).strict();
export type SocialConnection = z.infer<typeof socialConnectionSchema>;
export const socialConnectionsStatusSchema = z.object({
  networks: z.array(z.object({ network: socialNetworkSchema, label: z.string(), available: z.boolean(), reason: z.string().nullable(),
    connections: z.array(socialConnectionSchema) }).strict())
}).strict();
export type SocialConnectionsStatus = z.infer<typeof socialConnectionsStatusSchema>;
