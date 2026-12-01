import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { copyToClipboard } from '../lib/invoiceActions';
import { Button, LogoMark } from '../components/ui';

/**
 * Redirect target for the FreshBooks OAuth app (FreshBooks requires an HTTPS redirect URI).
 * It only displays the authorization code so it can be pasted into the import script.
 * The code is single-use, short-lived and useless without the app's client secret.
 */
export default function FreshbooksCallbackPage() {
  const [params] = useSearchParams();
  const code = params.get('code');
  const error = params.get('error_description') ?? params.get('error');
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-lg rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
        <div className="mb-4 flex items-center gap-2">
          <LogoMark />
          <span className="font-semibold">FreshBooks import</span>
        </div>
        {code ? (
          <>
            <p className="text-sm text-slate-600">FreshBooks authorized the import. Copy this code and paste it into the terminal where the import script is waiting.</p>
            <code className="mt-4 block break-all rounded-lg bg-slate-100 px-3 py-3 font-mono text-sm">{code}</code>
            <Button
              className="mt-4"
              onClick={async () => {
                setCopied(await copyToClipboard(code));
              }}
            >
              {copied ? 'Copied' : 'Copy code'}
            </Button>
            <p className="mt-4 text-xs text-slate-500">The code works once and expires in a few minutes.</p>
          </>
        ) : (
          <p className="text-sm text-rose-700">{error ? `FreshBooks returned an error: ${error}` : 'No authorization code in this link.'}</p>
        )}
      </div>
    </div>
  );
}
