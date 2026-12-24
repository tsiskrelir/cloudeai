'use client';
// Sign-in state in the header. Shows nothing when the server has no accounts
// (anonymous mode keeps working exactly as before).
import React from 'react';
import { useMe, signInHref, signOut } from './api';

export function AccountMenu({ dark = false }: { dark?: boolean }) {
  const me = useMe();
  if (!me?.accounts) return null;
  const link = dark ? 'text-white hover:text-white' : 'text-ink hover:text-ink';
  const cls = `inline-flex items-center min-h-[44px] px-[14px] rounded-lg border text-[15px] font-medium no-underline ${dark ? 'border-[#6E7DC4] hover:bg-white/10' : 'border-line-button bg-white hover:bg-[#F7F9FD]'} ${link}`;
  if (!me.user) return <a href={signInHref(typeof window !== 'undefined' ? window.location.pathname : '/')} className={cls}>Sign in</a>;
  return (
    <div className="flex items-center gap-2">
      <a href="/projects" className={cls}>Projects</a>
      <button type="button" onClick={() => void signOut()} title={me.user.email} className={`${cls} cursor-pointer bg-transparent`}>Sign out</button>
    </div>
  );
}
