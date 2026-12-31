import { inArray } from "drizzle-orm";
import { db } from "../models/db";
import { affiliates, users } from "../models/schema";
import { BadRequest, ConflictError } from "../Errors";
import { formatApiSubdomain, stripApiPrefix } from "../utils/subdomain";

const RESERVED_SUBDOMAINS = new Set([
  "www",
  "api",
  "admin",
  "dashboard",
  "app",
  "mail",
  "smtp",
  "ftp",
  "cdn",
  "static",
  "assets",
  "support",
  "help",
  "blog",
  "shop",
  "store",
  "auth",
  "login",
  "register",
  "super",
  "superback",
  "affiliate",
  "affiliates",
  "ns1",
  "ns2",
  "affilate",
  "affilates",
  "superadmin",
  "readymade",
  "template",
  "webmail",
  "autodiscover",
  "autoconfig",
]);

/**
 * تنظيف النص ليصبح صالحاً كـ subdomain
 * - حروف صغيرة (a-z) وأرقام (0-9) وشرطة (-) فقط
 * - إزالة المسافات والرموز والعلامات الخاصة
 * - منع البدء أو الانتهاء بشرطة أو تكرار الشرطات
 */
export function sanitizeSubdomain(
  rawInput: unknown,
  { minLength = 3, maxLength = 63 }: { minLength?: number; maxLength?: number } = {}
): string {
  if (!rawInput || typeof rawInput !== "string") {
    return "";
  }

  let cleaned = rawInput
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-") // استبدال أي رموز أو مسافات أو حروف غير إنجليزية بـ -
    .replace(/-{2,}/g, "-")      // دمج الشرطات المتكررة في شرطة واحدة
    .replace(/^-+|-+$/g, "");    // إزالة الشرطات من البداية والنهاية

  if (cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength).replace(/-+$/g, "");
  }

  if (cleaned.length < minLength) {
    return "";
  }

  return cleaned;
}

/**
 * توليد قائمة أسماء مقترحة نظيفة بناءً على الاسم الأساسي
 */
function buildCandidateSubdomains(baseSubdomain: string, maxLength = 63): string[] {
  const randomDigits = () => Math.floor(10 + Math.random() * 89); // رقمين عشوائيين

  const rawCandidates = [
    `${baseSubdomain}-store`,
    `${baseSubdomain}-shop`,
    `${baseSubdomain}-app`,
    `${baseSubdomain}1`,
    `${baseSubdomain}2`,
    `${baseSubdomain}-${randomDigits()}`,
    `${baseSubdomain}-${randomDigits()}`,
    `my-${baseSubdomain}`,
    `get-${baseSubdomain}`,
  ];

  const uniqueCleaned = new Set<string>();

  for (const candidate of rawCandidates) {
    const clean = sanitizeSubdomain(candidate, { minLength: 3, maxLength });
    if (clean && clean !== baseSubdomain && !RESERVED_SUBDOMAINS.has(clean)) {
      uniqueCleaned.add(clean);
    }
  }

  return Array.from(uniqueCleaned);
}

/**
 * التحقق من إمكانية إنشاء الـ subdomain واقتراح بديل لو كان محجوزاً
 */
export async function checkAndPrepareSubdomain(inputSubdomain: unknown) {
  const cleanSubdomain = sanitizeSubdomain(inputSubdomain);

  if (!cleanSubdomain) {
    return {
      can_make: false,
      subdomain: "",
      suggested_subdomain: null,
      reason: "INVALID_SUBDOMAIN",
    };
  }

  const getTakenSet = async (subdomains: string[]): Promise<Set<string>> => {
    if (subdomains.length === 0) return new Set();
    const lookupValues = Array.from(
      new Set(subdomains.flatMap((s) => [s, formatApiSubdomain(s)]))
    );
    const rows = await db
      .select({ subdomain: users.subdomain })
      .from(users)
      .where(inArray(users.subdomain, lookupValues));

    const taken = await getAffiliateSubdomains(subdomains);
    for (const row of rows) {
      const val = row.subdomain.toLowerCase();
      taken.add(val);
      taken.add(val.startsWith("api-") ? val.slice(4) : val);
    }
    return taken;
  };

  if (RESERVED_SUBDOMAINS.has(cleanSubdomain)) {
    const candidates = buildCandidateSubdomains(cleanSubdomain);
    const takenSet = await getTakenSet(candidates);
    const suggestedSubdomain = candidates.find((c) => !takenSet.has(c)) || null;

    return {
      can_make: false,
      subdomain: cleanSubdomain,
      suggested_subdomain: suggestedSubdomain,
      reason: "RESERVED_SUBDOMAIN",
    };
  }

  // التحقق هل الـ subdomain مستخدم بالفعل لمتجر (بصيغة zara أو api-zara) أو لأفلييت
  const isTaken = (await getTakenSet([cleanSubdomain])).size > 0;

  if (!isTaken) {
    return {
      can_make: true,
      subdomain: cleanSubdomain,
      suggested_subdomain: null,
    };
  }

  // لو موجود: توليد اقتراحات نظيفة وفحص المتاح منها في قاعدة البيانات
  const candidates = buildCandidateSubdomains(cleanSubdomain);
  const takenCandidates = await getTakenSet(candidates);
  let suggestedSubdomain =
    candidates.find((candidate) => !takenCandidates.has(candidate)) || null;

  // fallback احتياطي لو كل الاقتراحات السابقة كانت محجوزة
  if (!suggestedSubdomain) {
    for (let i = 0; i < 5; i++) {
      const fallback = sanitizeSubdomain(
        `${cleanSubdomain}-${Date.now().toString().slice(-4)}${i}`
      );
      if (!fallback) continue;
      if ((await getTakenSet([fallback])).size === 0) {
        suggestedSubdomain = fallback;
        break;
      }
    }
  }

  return {
    can_make: false,
    subdomain: cleanSubdomain,
    suggested_subdomain: suggestedSubdomain,
  };
}

/** Affiliates and stores share `*.wegostores.com`, so a name can be used only once. */
export async function getAffiliateSubdomains(subdomains: string[]): Promise<Set<string>> {
  const names = Array.from(new Set(subdomains.map(stripApiPrefix).filter(Boolean)));
  if (names.length === 0) return new Set();
  const rows = await db
    .select({ subdomain: affiliates.subdomain })
    .from(affiliates)
    .where(inArray(affiliates.subdomain, names));
  return new Set(rows.map((r) => String(r.subdomain).toLowerCase()));
}

export async function assertNotAffiliateSubdomain(subdomain: string): Promise<void> {
  if ((await getAffiliateSubdomains([subdomain])).size > 0) {
    throw new ConflictError("Subdomain already exists");
  }
}

/** Checks a name chosen by an affiliate. Returns it, or throws 400 (bad name) or 409 (taken). */
export async function assertSubdomainAvailable(name: string): Promise<string> {
  if (RESERVED_SUBDOMAINS.has(name) || name.startsWith("api-")) {
    throw new BadRequest("Subdomain is reserved");
  }
  const result = await checkAndPrepareSubdomain(name);
  if (!result.can_make || result.subdomain !== name) {
    if (result.reason || result.subdomain !== name) throw new BadRequest("Subdomain is not valid");
    throw new ConflictError("Subdomain already exists", {
      suggested_subdomain: result.suggested_subdomain,
    });
  }
  return name;
}
