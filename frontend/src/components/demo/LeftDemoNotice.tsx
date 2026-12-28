import { useEffect, useState } from "react";
import { DEMO_ROOT, forgetDemoVisit, leftDemo } from "../../config/appMode";
import { Button, buttonClass } from "../ui/Button";
import { Modal } from "../ui/Modal";

/**
 * On the real app, in a tab that was in demo mode: someone signed in to both can get here by editing the address, and the
 * only other sign is that the "Demo mode" flag is gone. Shown until answered, so a reload doesn't lose it.
 */
export function LeftDemoNotice() {
  const [open, setOpen] = useState(leftDemo);

  // The browser's Back button can bring a page back as it was, without loading it again.
  useEffect(() => {
    const check = () => setOpen(leftDemo());
    window.addEventListener("pageshow", check);
    return () => window.removeEventListener("pageshow", check);
  }, []);

  if (!open) return null;
  const carryOn = () => { forgetDemoVisit(); setOpen(false); };
  return (
    <Modal title="You have left demo mode" onClose={carryOn}>
      <div className="space-y-4">
        <p className="text-[13px] text-warmstone-800">This is the real app. Anything you save here changes the real records.</p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <a href={`${DEMO_ROOT}/`} className={buttonClass("secondary")}>Go back to demo</a>
          <Button onClick={carryOn}>Continue in the real app</Button>
        </div>
      </div>
    </Modal>
  );
}
