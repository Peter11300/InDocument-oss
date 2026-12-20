/**
 * scoped-prisma：所有 API route 必須透過 createScopedPrisma(userId) 取得 client，
 * 直接 import 原始 prisma 在 ESLint 層被禁止（見 eslint.config.mjs）。
 *
 * 自動把 `where: { userId }` 注入受保護 model 的查詢，避免 IDOR 與多租戶洩漏。
 *
 * ⚠️ 已知限制（必須個別處理）：
 *   - aggregate / groupBy 的 where 結構與其他不同，extension 無法統一注入
 *   - 涉及 join / nested include 時，內層 model 必須是受保護的，否則 still leaky
 *   - Account / Session / VerificationToken 屬於 Auth.js 內部表，不適用此 scope
 */

import { Prisma } from '@prisma/client';
import { prisma } from './prisma';

// 受多租戶保護的 model；其他（Account / Session / VerificationToken / User 自身）不適用
export const SCOPED_MODELS = [
  'supplier',
  'purchaseOrder',
  'payment',
  'attachment',
  'auditLog',
  'driveFile',
  'knownMerchant',
] as const;

// 透過父關聯隔離的 model：自身沒 userId，透過 relation 上的 userId 過濾。
// 例如 PurchaseItem 沒 userId 欄位，靠 purchaseOrder.userId。
const RELATION_SCOPED_MODELS = {
  purchaseItem: { relation: 'purchaseOrder' },
} as const;
type RelationScopedModel = keyof typeof RELATION_SCOPED_MODELS;

export function createScopedPrisma(userId: string) {
  if (!userId) {
    throw new Error('createScopedPrisma 必須帶 userId — 多租戶隔離前提');
  }

  // 共用的注入邏輯：先試 relation-scoped（PurchaseItem），再試 self-scoped（其他）
  const inject = (model: string, args: unknown) => {
    const rel = relationScopedFor(model);
    if (rel) return injectRelationFilter(args, rel.relation, userId);
    if (isScopedModel(model)) return injectUserIdFilter(args, userId);
    return args;
  };
  const injectCreate = (model: string, args: unknown) => {
    if (isScopedModel(model)) return injectUserIdInData(args, userId);
    // relation-scoped 不需要 inject create（隔離靠 parent relation）
    return args;
  };
  const isAnyScoped = (model: string) =>
    isScopedModel(model) || relationScopedFor(model) !== null;
  // 無法安全注入 userId 的操作：不處理就會原樣送出、跨租戶，所以一律拒絕
  const reject = (op: string) =>
    async <A, R>({ model, args, query }: { model: string; args: A; query: (args: A) => R }) => {
      if (!isAnyScoped(model)) return query(args);
      throw new Error(`[scoped-prisma] ${model}.${op} 無法自動帶入 userId，請改用 findFirst / create / update`);
    };

  return prisma.$extends({
    name: 'tenantScope',
    query: {
      $allModels: {
        async findFirst({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async findFirstOrThrow({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async findUnique({ model, args, query }) {
          // findUnique 的 where 是 unique input，無法注入 userId；
          // 用 findFirst 替代或在 application layer 強制 join 檢查
          if (!isAnyScoped(model)) return query(args);
          throw new Error(
            `[scoped-prisma] ${model}.findUnique 在多租戶情境下不安全，請改用 findFirst({ where: { id, userId } })`,
          );
        },
        findUniqueOrThrow: reject('findUniqueOrThrow'),
        upsert: reject('upsert'),
        createMany: reject('createMany'),
        createManyAndReturn: reject('createManyAndReturn'),
        async findMany({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async count({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async update({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async updateMany({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async delete({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async deleteMany({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async create({ model, args, query }) {
          return query(injectCreate(model, args) as typeof args);
        },
        async aggregate({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
        async groupBy({ model, args, query }) {
          return query(inject(model, args) as typeof args);
        },
      },
    },
  });
}

export function relationScopedFor(model: string): { relation: string } | null {
  const key = (model.charAt(0).toLowerCase() + model.slice(1)) as RelationScopedModel;
  return key in RELATION_SCOPED_MODELS ? RELATION_SCOPED_MODELS[key] : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function injectRelationFilter(args: any, relation: string, userId: string): any {
  const existing = args?.where ?? {};
  const existingRel = existing[relation] ?? {};
  return {
    ...args,
    where: {
      ...existing,
      [relation]: { ...existingRel, userId },
    },
  };
}

function isScopedModel(model: string): boolean {
  return SCOPED_MODELS.includes(model.charAt(0).toLowerCase() + model.slice(1) as typeof SCOPED_MODELS[number]);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function injectUserIdFilter(args: any, userId: string): any {
  return {
    ...args,
    where: {
      ...(args?.where ?? {}),
      userId,
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function injectUserIdInData(args: any, userId: string): any {
  return {
    ...args,
    data: {
      ...(args?.data ?? {}),
      userId,
    },
  };
}

export type ScopedPrisma = ReturnType<typeof createScopedPrisma>;

// 暴露原始 prisma 給 transaction 使用（$transaction 內必須維持 userId 邊界）
export { prisma as unsafePrisma } from './prisma';
export { Prisma };
