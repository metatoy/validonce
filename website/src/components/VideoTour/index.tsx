// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// "Watch the 30-second tour": a button that opens the YouTube Short in a dialog. Nothing from YouTube loads
// until the visitor clicks (privacy-enhanced youtube-nocookie.com), so the page stays fast and cookie-free.

import { type ReactNode, useRef, useState } from "react";

const VIDEO_ID = "FTnaKA9hpYU";

export default function VideoTour(): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  const show = () => {
    setOpen(true);
    dialog.current?.showModal();
  };
  const close = () => {
    dialog.current?.close();
  };

  return (
    <>
      <button type="button" className="video-pill" onClick={show}>
        <span aria-hidden="true" className="video-pill__icon">▶</span>
        Watch the 30-second tour
      </button>
      <dialog
        ref={dialog}
        className="video-dialog"
        aria-label="validonce in 30 seconds"
        onClose={() => setOpen(false)}
        onClick={(e) => {
          // A click on the backdrop (the dialog itself, not its content) closes it.
          if (e.target === dialog.current) close();
        }}
      >
        <div className="video-dialog__frame">
          {open && (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${VIDEO_ID}?autoplay=1&rel=0&cc_load_policy=1&playsinline=1`}
              title="validonce in 30 seconds (YouTube)"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
            />
          )}
        </div>
        <button type="button" className="video-dialog__close" onClick={close}>
          Close
        </button>
      </dialog>
    </>
  );
}
