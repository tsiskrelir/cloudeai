// lib/audit/analyzers/social.ts
import type { SocialData } from '../types';


export function analyzeSocial(doc: Document): SocialData {
  // Facebook reads og:* from property= and name=, Twitter/X reads twitter:* from name= and property=.
  const meta = (key: string) => doc.querySelector(`meta[property="${key}" i], meta[name="${key}" i]`)?.getAttribute('content')?.trim() || null;
  const og = {
    title: meta('og:title'),
    description: meta('og:description'),
    image: meta('og:image'),
    url: meta('og:url'),
    type: meta('og:type'),
    siteName: meta('og:site_name'),
    locale: meta('og:locale'),
  };
  const twitter = {
    card: meta('twitter:card'),
    site: meta('twitter:site'),
    creator: meta('twitter:creator'),
    title: meta('twitter:title'),
    description: meta('twitter:description'),
    image: meta('twitter:image'),
  };
  return { og, twitter, isComplete: !!(og.title && og.description && og.image && og.url), hasArticleTags: !!(doc.querySelector('meta[property="article:published_time"]') || doc.querySelector('meta[property="article:author"]')) };
}
