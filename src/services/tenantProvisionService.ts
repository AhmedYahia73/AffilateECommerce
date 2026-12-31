import crypto from "crypto";
import bcrypt from "bcrypt";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "../models/db";
import { affiliateStoreExtras, packages, users } from "../models/schema";
import { ConflictError, NotFound } from "../Errors";
import { calculateSubscriptionEndDate } from "../utils/subscription";
import { formatApiSubdomain, stripApiPrefix } from "../utils/subdomain";
import { assertNotAffiliateSubdomain } from "./subdomainService";
import {
  createTenantSchema,
  deleteTenantSchema,
  seedTenantOwnerAdmin,
  CreatedTenantAdmin,
} from "./tenantSchemaService";

export interface ProvisionTenantInput {
  name: string;
  email: string;
  subdomain: string;
  phone: string;
  sales_name?: string | null;
  password: string;
  /** Affiliate that creates this store. */
  affiliate_id: string;
  custom_domain?: string | null;
  /** Saved as unpaid. They work only after the client pays. */
  extras?: { extra_id: string; billing_cycle: "once" | "monthly" | "yearly" }[];
}

export interface ProvisionTenantResult {
  subdomain: string;
  admin: CreatedTenantAdmin;
  user: {
    id: string;
    name: string;
    email: string;
    subdomain: string;
    phone: string;
    sales_name: string | null;
    package_id: string | null;
    orders_from: number;
    orders_to: number | null;
    orders: number;
    wallet: string;
    start_date: string | null;
    end_date: string | null;
  };
}

/**
 * Copy of the ECommerce provisioning, limited to stores created by an affiliate: starter package,
 * wallet 0. The tenant schema files must stay the same as in ECommerce.
 *
 * Creates a tenant user in the central `users` table, creates their `api-<name>` MySQL schema,
 * and seeds the owner account in `<schema>.admin` with atomic rollback on failure.
 */
export async function provisionTenantUser(
  input: ProvisionTenantInput
): Promise<ProvisionTenantResult> {
  const { name, email, subdomain, phone, sales_name, password } = input;
  const normalizedSalesName = sales_name?.trim() || null;
  const apiSubdomain = formatApiSubdomain(subdomain);
  const baseSubdomain = stripApiPrefix(apiSubdomain);
  await assertNotAffiliateSubdomain(apiSubdomain);

  const existingEmail = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (existingEmail[0]) {
    throw new ConflictError("Email already exists");
  }

  const existingSubdomain = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.subdomain, [apiSubdomain, baseSubdomain]))
    .limit(1);
  if (existingSubdomain[0]) {
    throw new ConflictError("Subdomain already exists");
  }

  const existingPhone = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.phone, phone))
    .limit(1);
  if (existingPhone[0]) {
    throw new ConflictError("Phone already exists");
  }

  const [starterPkg] = await db.select().from(packages).where(eq(packages.sort, 1)).limit(1);
  if (!starterPkg) {
    throw new NotFound("Default starter package (sort = 1) not found");
  }
  const now = new Date();
  const startDate = now.toISOString().split("T")[0];
  const endDate = calculateSubscriptionEndDate(now);

  const hashedPassword = await bcrypt.hash(password, 10);
  const userId = crypto.randomUUID();

  await db.insert(users).values({
    id: userId,
    name,
    email,
    subdomain: apiSubdomain,
    phone,
    sales_name: normalizedSalesName,
    password: hashedPassword,
    package_id: starterPkg.id,
    orders_from: starterPkg.orders_from,
    orders_to: starterPkg.orders_to,
    orders: 0,
    wallet: "0.00",
    start_date: startDate,
    end_date: endDate,
    affiliate_id: input.affiliate_id,
    affiliate_source: "affiliate",
    affiliate_joined_at: sql`CURRENT_TIMESTAMP`,
    ...(input.custom_domain
      ? {
          custom_domain: input.custom_domain,
          custom_domain_status: "pending_dns" as const,
          custom_domain_created_at: sql`CURRENT_TIMESTAMP`,
        }
      : {}),
  });

  try {
    if (input.extras?.length) {
      await db
        .insert(affiliateStoreExtras)
        .values(input.extras.map((extra) => ({ ...extra, user_id: userId })));
    }
    await createTenantSchema(apiSubdomain);
    const createdAdmin = await seedTenantOwnerAdmin(apiSubdomain, {
      name,
      email,
      phone,
      hashedPassword,
    });

    return {
      subdomain: apiSubdomain,
      admin: createdAdmin,
      user: {
        id: userId,
        name,
        email,
        subdomain: apiSubdomain,
        phone,
        sales_name: normalizedSalesName,
        package_id: starterPkg.id,
        orders_from: starterPkg.orders_from,
        orders_to: starterPkg.orders_to,
        orders: 0,
        wallet: "0.00",
        start_date: startDate,
        end_date: endDate,
      },
    };
  } catch (schemaError) {
    try {
      await db.delete(users).where(eq(users.id, userId));
    } catch (cleanupUserErr) {
      console.error(`Rollback: Failed to delete user "${apiSubdomain}":`, cleanupUserErr);
    }
    try {
      await deleteTenantSchema(apiSubdomain);
    } catch (cleanupSchemaErr) {
      console.error(`Rollback: Failed to drop schema "${apiSubdomain}":`, cleanupSchemaErr);
    }
    throw schemaError;
  }
}
