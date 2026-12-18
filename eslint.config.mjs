import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({
  baseDirectory: import.meta.dirname,
});

export default [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/lib/prisma'],
              message: '請改用 @/lib/scoped-prisma 的 createScopedPrisma(userId) 來確保多租戶隔離',
            },
          ],
        },
      ],
      // 禁止 prisma.$queryRawUnsafe（SQL injection 風險）
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name='$queryRawUnsafe']",
          message: '禁用 $queryRawUnsafe — 請用 $queryRaw tagged template 確保 prepared statement',
        },
        {
          selector: "MemberExpression[property.name='$executeRawUnsafe']",
          message: '禁用 $executeRawUnsafe — 請用 $executeRaw tagged template',
        },
      ],
    },
  },
];
