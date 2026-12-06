// The fields of tool-deps NousToolOutcome this reads and writes (its own copy: no import cycle, as image-edit.ts).
type NousToolOutcome = { ok: boolean; display: string; result: string; images?: Array<{ data: string; mimeType: string }>; attachmentIds?: string[] };
type ChatImageMime = "image/png" | "image/jpeg" | "image/webp";
export type ShowImage = (owner: string, input: { filename: string; mimeType: ChatImageMime; bytes: Buffer }) => Promise<string>;

/**
 * space_look {show: true} (operator 2/12 nous_msg:b3d458f1, box «βρες μου το φθηνότερο προϊόν και δείξε μου το»: the pane's screenshot existed and the
 * answer carried no photo): the picture Nous looked at also goes on the turn's answer as a chat image, as space_nous_image_edit's result does.
 */
export async function showLook<T extends NousToolOutcome>(outcome: T, owner: string, show: ShowImage | undefined): Promise<T> {
  const image = outcome.ok ? outcome.images?.[0] : undefined;
  if (!image) return outcome;
  if (!show || !/^image\/(?:png|jpeg|webp)$/.test(image.mimeType)) return { ...outcome, result: `${outcome.result}\nNot put in your answer: ${show ? `${image.mimeType} is no chat photo` : "this instance keeps no chat photos"}.` };
  const id = await show(owner, { filename: `look.${image.mimeType.slice(6).replace("jpeg", "jpg")}`, mimeType: image.mimeType as ChatImageMime, bytes: Buffer.from(image.data, "base64") });
  return { ...outcome, attachmentIds: [id], result: `${outcome.result}\nThis picture is attached to your answer (${id}): the operator sees it there.` };
}
