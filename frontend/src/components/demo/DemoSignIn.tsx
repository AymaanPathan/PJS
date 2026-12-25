import { useDemoPeople } from "../../state/useDemoPeople";
import { DemoPersonSelect } from "./DemoPersonSelect";

/** On demo mode's sign-in page: what this is, and whose work to practise. The password is the class's, from the teacher. */
export function DemoSignIn({ username, onPick }: { username: string; onPick: (username: string) => void }) {
  const demo = useDemoPeople();
  return (
    <div className="space-y-3 rounded-xl border border-ambernut-200 bg-ambernut-50 p-4">
      <p className="text-[12px] text-ambernut-800">Practice data only. Nothing here changes the real records. Choose whose work to practise, then type the demo password you were given.</p>
      {demo && <DemoPersonSelect label="Practise as" people={demo.people} value={username} onChange={onPick} />}
    </div>
  );
}
