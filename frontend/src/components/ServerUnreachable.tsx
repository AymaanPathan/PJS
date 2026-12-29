import { Button } from "./ui/Button";

/** Before the app can start: which year to open is the server's to say, and it didn't answer. */
export function ServerUnreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-3 bg-warmstone-50 px-4 text-center">
      <span aria-hidden="true" className="material-symbols-outlined text-[28px] text-danger-700">cloud_off</span>
      <h1 className="text-[17px] font-bold text-warmstone-900">Can't reach the server</h1>
      <p className="text-[13px] text-warmstone-500">Check the internet connection and try again.</p>
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}
