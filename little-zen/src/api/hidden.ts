import { LocalStorage } from "@vicinae/api";

import { emptyBlocklist, type Blocklist } from "~/utils/blocklist.ts";

/** Kept per profile: one Zen install can hold several. */
const key = (profile: string): string => `little-zen:blocklist:${profile}`;

export async function loadBlocklist(profile: string): Promise<Blocklist> {
  const raw = await LocalStorage.getItem<string>(key(profile));
  if (!raw) return emptyBlocklist();
  try {
    const parsed = JSON.parse(raw) as Partial<Blocklist>;
    return {
      urls: Array.isArray(parsed.urls) ? parsed.urls.filter((entry): entry is string => typeof entry === "string") : [],
      hosts: Array.isArray(parsed.hosts) ? parsed.hosts.filter((entry): entry is string => typeof entry === "string") : [],
    };
  } catch {
    return emptyBlocklist();
  }
}

export async function saveBlocklist(profile: string, blocklist: Blocklist): Promise<void> {
  await LocalStorage.setItem(key(profile), JSON.stringify(blocklist));
}
