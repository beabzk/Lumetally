import { useEffect, useRef } from 'react';
import { version } from '../../package.json';
export function AboutDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      className="about-dialog"
      ref={dialog}
      onCancel={close}
      aria-labelledby="about-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <h2 id="about-title">
        Lumetally <small>{version}</small>
      </h2>
      <p>Open-source network monitoring for Windows.</p>
      <p>Traffic history and country lookups stay on this computer. Built with Rust, Windows ETW, SQLite and Tauri.</p>
      <p>Country data: sapics/ip-location-db, PDDL 1.0. Lumetally is an independent, MIT-licensed project.</p>
      <button className="button" onClick={close}>
        Close
      </button>
    </dialog>
  );
}
