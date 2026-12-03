import type { ReactNode } from "react";
import { Drawer } from "vaul";

/** A phone's file Details as a bottom sheet you drag down to close (Vaul, plan clipboard:uY7PO19Wt0Ke); lazy so desktops never load it. */
export default function FileInfoSheet({ filename, onClose, children }: { filename: string; onClose(): void; children: ReactNode }) {
  return (
    <Drawer.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay className="file-info-sheet-overlay" />
        <Drawer.Content className="file-info-sheet" aria-describedby={undefined}>
          <div className="file-info-sheet-handle" aria-hidden="true" />
          <Drawer.Title className="file-info-sheet-title">{`Details of ${filename}`}</Drawer.Title>
          <div className="file-info-body">{children}</div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
