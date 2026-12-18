/**
 * 開發 / 測試用 seed。
 * T8 採納：seed 5 個常見廠商；3 筆 PO（已逾期 / 7 天內到期 / 未到期）給 Tracer Bullet 用。
 *
 * 跑法：npx prisma db seed
 */

import { PrismaClient, PaymentTermType, PurchaseOrderStatus } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding...');

  // 預設老闆使用者（之後 Google 登入會自動建立 emailVerified；這裡測試用先寫死）
  const user = await prisma.user.upsert({
    where: { email: 'demo@hardworkman.com' },
    update: {},
    create: {
      email: 'demo@hardworkman.com',
      name: '測試老闆',
      shopName: '示範小吃店',
    },
  });
  console.log(`✅ User: ${user.email}`);

  // 5 個常見廠商
  const suppliersData = [
    { name: '阿明食材行', paymentTermType: PaymentTermType.NET_DAYS, paymentTermDays: 30, contactName: '林大哥' },
    { name: '中油瓦斯', paymentTermType: PaymentTermType.CASH, paymentTermDays: 0 },
    { name: '台啤酒商', paymentTermType: PaymentTermType.EOM_NET_DAYS, paymentTermDays: 30 },
    { name: '日日雜貨', paymentTermType: PaymentTermType.NET_DAYS, paymentTermDays: 15 },
    { name: '紙品行', paymentTermType: PaymentTermType.NET_DAYS, paymentTermDays: 30 },
  ];

  const suppliers = await Promise.all(
    suppliersData.map((s) =>
      prisma.supplier.upsert({
        where: { userId_name: { userId: user.id, name: s.name } },
        update: {},
        create: { ...s, userId: user.id },
      }),
    ),
  );
  console.log(`✅ Suppliers: ${suppliers.length}`);

  // 3 筆 PO
  const today = new Date();
  const daysAgo = (n: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() - n);
    return d;
  };
  const daysFromNow = (n: number) => daysAgo(-n);

  const ordersData = [
    {
      supplier: suppliers[0],
      orderDate: daysAgo(40),
      dueDate: daysAgo(10), // 已逾期 10 天
      subtotal: '5000.00',
      taxAmount: '250.00',
      total: '5250.00',
      label: '已逾期 10 天',
    },
    {
      supplier: suppliers[2],
      orderDate: daysAgo(15),
      dueDate: daysFromNow(5), // 7 天內到期
      subtotal: '12000.00',
      taxAmount: '600.00',
      total: '12600.00',
      label: '7 天內到期',
    },
    {
      supplier: suppliers[3],
      orderDate: today,
      dueDate: daysFromNow(15),
      subtotal: '3500.00',
      taxAmount: '175.00',
      total: '3675.00',
      label: '未到期',
    },
  ];

  for (const o of ordersData) {
    const order = await prisma.purchaseOrder.create({
      data: {
        userId: user.id,
        supplierId: o.supplier.id,
        orderDate: o.orderDate,
        dueDate: o.dueDate,
        status: PurchaseOrderStatus.CONFIRMED,
        subtotal: o.subtotal,
        taxAmount: o.taxAmount,
        total: o.total,
        items: {
          create: [
            {
              itemName: '示範品項',
              unit: '箱',
              quantity: '10',
              unitPrice: (parseFloat(o.subtotal) / 10).toFixed(2),
              amount: o.subtotal,
            },
          ],
        },
      },
    });
    console.log(`✅ PO ${order.id} (${o.label})`);
  }

  console.log('🎉 Seed 完成');
}

main()
  .catch((e) => {
    console.error('❌ Seed 失敗:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
