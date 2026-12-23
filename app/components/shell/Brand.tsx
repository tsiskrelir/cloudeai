'use client';

import React from 'react';

/** The Web & SEO mark: two skewed bars and the lime ampersand. */
export const BrandMark = ({ dark = false }: { dark?: boolean }) => (
  <svg width="46" height="36" viewBox="0 0 46 36" aria-hidden="true">
    <path d="M4 0h20l12 36H16z" fill="#00CCFF" transform="translate(-4 0)" />
    <path d="M14 0h18l12 36H26z" fill="#FF00FF" />
    <path d="M9 0h17a4 4 0 0 1 4 3l9 28a4 4 0 0 1-4 5H20a4 4 0 0 1-4-3L5 5a4 4 0 0 1 4-5z" fill={dark ? '#0B1440' : '#14215C'} />
    <text x="22" y="26" textAnchor="middle" fontFamily="Archivo, sans-serif" fontWeight="800" fontSize="21" fill="#99FF00">&amp;</text>
  </svg>
);

export const BrandWord = () => (
  <span className="font-display font-extrabold text-[19px] leading-[0.95]" style={{ fontStretch: '125%' }}>WEB<br />SEO</span>
);

export const btn = {
  primary: 'inline-flex items-center justify-center min-h-[44px] px-5 rounded-lg bg-lime text-ink-deep font-semibold hover:brightness-95 disabled:opacity-60 disabled:cursor-not-allowed',
  secondary: 'inline-flex items-center justify-center gap-2 min-h-[44px] px-[14px] rounded-lg border border-line-button bg-white text-ink font-medium text-[15px] hover:bg-[#F7F9FD] disabled:opacity-50 disabled:cursor-not-allowed',
  ink: 'inline-flex items-center justify-center min-h-[48px] px-[22px] rounded-lg bg-ink text-white font-semibold no-underline hover:bg-[#1d2d78] hover:text-white',
  link: 'min-h-[44px] px-1 bg-transparent border-0 text-ink-muted font-medium text-[15px] underline underline-offset-[3px] cursor-pointer hover:text-ink',
};

export const field = 'w-full box-border border-[1.5px] border-line-field rounded-lg bg-white text-ink font-mono text-[16px] px-4';

export const H2 = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => (
  <h2 className={`m-0 font-display font-bold text-[28px] leading-tight ${className}`} style={{ fontStretch: '112%' }}>{children}</h2>
);
