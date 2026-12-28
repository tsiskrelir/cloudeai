'use client';
// Deleting the signed-in account (Google API user-data policy: users can
// remove their data). Asks for the e-mail address as confirmation.
import React, { useState } from 'react';
import { api } from './api';
import { btn } from '../shell/Brand';
import { card } from '../crawl/ui';

export function DeleteAccount({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const del = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await api('/api/me', { method: 'DELETE', json: { confirm } });
      window.location.assign('/?account=deleted');
    } catch (err) { setState({ error: err instanceof Error ? err.message : 'The account could not be deleted.' }); }
  };
  return (
    <div className={`mt-5 ${card} p-4 flex flex-col gap-3 text-[14px]`}>
      <h3 className="m-0 text-[16px] font-semibold">Account</h3>
      <p className="m-0 text-ink-muted">Signed in as {email}. <a href="/privacy" className="underline text-ink">How your data is used</a>.</p>
      {!open ? (
        <button type="button" className={btn.secondary} onClick={() => setOpen(true)}>Delete my account…</button>
      ) : (
        <form onSubmit={del} className="flex flex-col gap-3">
          <p className="m-0">This deletes your account and every workspace only you belong to, with its projects, crawls and imported Search Console, Analytics and Bing data. Google access you granted to this tool is revoked. In workspaces shared with others you are removed and your connections are revoked; their projects stay. This cannot be undone.</p>
          <label className="flex flex-col gap-1">Type your e-mail address to confirm<input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" className="min-h-[44px] px-3 border border-line-button rounded-lg" /></label>
          <div className="flex gap-2 flex-wrap">
            <button type="submit" className="inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg border-[1.5px] border-bad bg-white text-bad font-semibold hover:bg-[#FBF1EE] disabled:opacity-50 disabled:cursor-not-allowed" disabled={state.busy || confirm.trim().toLowerCase() !== email.toLowerCase()}>{state.busy ? 'Deleting…' : 'Delete account'}</button>
            <button type="button" className={btn.secondary} onClick={() => { setOpen(false); setConfirm(''); setState({}); }}>Cancel</button>
          </div>
          {state.error && <p role="alert" className="m-0 text-bad">{state.error}</p>}
        </form>
      )}
    </div>
  );
}
