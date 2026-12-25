import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({
  baseDirectory: import.meta.dirname,
});

export default [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // 解構時故意丟掉的欄位用 _ 開頭
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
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
  {
    // 測試要直接改資料庫、造不合型別的假資料，不受租戶隔離與型別規則限制
    files: ['tests/**', '**/__tests__/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-restricted-imports': 'off',
      'no-restricted-syntax': 'off',
    },
  },
];
