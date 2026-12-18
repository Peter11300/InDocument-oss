/**
 * 首次使用 Demo 模式登入時，自動建立通用中小企業示範供應商與 5 筆進貨單
 * （已付清 / 已逾期 / 即將到期 / 未到期），讓使用者 Quickstart 後立刻體驗完整看板與過帳流程。
 */
import {
  PaymentTermType,
  PurchaseOrderStatus,
  SupplierCategory,
  type PrismaClient,
} from '@prisma/client';

export async function ensureDemoSeed(prisma: PrismaClient, userId: string): Promise<void> {
  const existing = await prisma.supplier.count({ where: { userId } });
  if (existing > 0) return;

  const suppliersData = [
    {
      name: '宏達包材實業有限公司',
      category: SupplierCategory.PACKAGING,
      paymentTermType: PaymentTermType.NET_DAYS,
      paymentTermDays: 30,
      contactName: '林經理',
      mobile: '0912-345-678',
    },
    {
      name: '信義原物料批發行',
      category: SupplierCategory.DRY_GOODS,
      paymentTermType: PaymentTermType.EOM_NET_DAYS,
      paymentTermDays: 30,
      contactName: '陳小姐',
      mobile: '0922-111-222',
    },
    {
      name: '永新設備耗材股份有限公司',
      category: SupplierCategory.OTHER,
      paymentTermType: PaymentTermType.NET_DAYS,
      paymentTermDays: 15,
      contactName: '王先生',
    },
    {
      name: '日昇農產物流中心',
      category: SupplierCategory.PRODUCE,
      paymentTermType: PaymentTermType.NET_DAYS,
      paymentTermDays: 30,
    },
    {
      name: '建興五金雜貨行（現金）',
      category: SupplierCategory.OTHER,
      paymentTermType: PaymentTermType.CASH,
      paymentTermDays: 0,
    },
  ];

  const suppliers = await Promise.all(
    suppliersData.map((s) =>
      prisma.supplier.upsert({
        where: { userId_name: { userId, name: s.name } },
        update: {},
        create: { ...s, userId },
      }),
    ),
  );

  const today = new Date();
  const shiftDays = (n: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + n);
    return d;
  };

  const formatOrderNo = (d: Date, seq: number) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `P-${y}${m}${day}-${String(seq).padStart(3, '0')}`;
  };

  const ordersData = [
    {
      supplier: suppliers[1],
      orderDate: shiftDays(-62),
      dueDate: shiftDays(-32),
      subtotal: '8800.00',
      taxAmount: '440.00',
      total: '9240.00',
      paidAmount: '9240.00',
      items: [
        { itemName: '標準原料箱 A 款', unit: '箱', quantity: '15', unitPrice: '360.00', amount: '5400.00' },
        { itemName: '耗材補充組', unit: '組', quantity: '10', unitPrice: '340.00', amount: '3400.00' },
      ],
    },
    {
      supplier: suppliers[0],
      orderDate: shiftDays(-38),
      dueDate: shiftDays(-8),
      subtotal: '5000.00',
      taxAmount: '250.00',
      total: '5250.00',
      paidAmount: '0.00',
      items: [
        { itemName: '瓦楞出貨紙箱 40×30', unit: '捆', quantity: '5', unitPrice: '600.00', amount: '3000.00' },
        { itemName: '封箱膠帶（箱裝）', unit: '箱', quantity: '4', unitPrice: '500.00', amount: '2000.00' },
      ],
    },
    {
      supplier: suppliers[1],
      orderDate: shiftDays(-34),
      dueDate: shiftDays(-4),
      subtotal: '7400.00',
      taxAmount: '370.00',
      total: '7770.00',
      paidAmount: '7770.00',
      items: [
        { itemName: '標準原料箱 A 款', unit: '箱', quantity: '20', unitPrice: '370.00', amount: '7400.00' },
      ],
    },
    {
      supplier: suppliers[1],
      orderDate: shiftDays(-15),
      dueDate: shiftDays(4),
      subtotal: '12000.00',
      taxAmount: '600.00',
      total: '12600.00',
      paidAmount: '0.00',
      items: [
        { itemName: '標準原料箱 A 款', unit: '箱', quantity: '20', unitPrice: '380.00', amount: '7600.00' },
        { itemName: '高規格包材卷', unit: '卷', quantity: '8', unitPrice: '550.00', amount: '4400.00' },
      ],
    },
    {
      supplier: suppliers[2],
      orderDate: today,
      dueDate: shiftDays(15),
      subtotal: '3500.00',
      taxAmount: '175.00',
      total: '3675.00',
      paidAmount: '0.00',
      items: [
        { itemName: '熱感標籤貼紙 50×30mm', unit: '箱', quantity: '5', unitPrice: '420.00', amount: '2100.00' },
        { itemName: '收據捲紙 80mm（50捲）', unit: '箱', quantity: '2', unitPrice: '700.00', amount: '1400.00' },
      ],
    },
  ];

  for (let i = 0; i < ordersData.length; i++) {
    const o = ordersData[i];
    await prisma.purchaseOrder.create({
      data: {
        userId,
        supplierId: o.supplier.id,
        orderNumber: formatOrderNo(o.orderDate, i + 1),
        orderDate: o.orderDate,
        dueDate: o.dueDate,
        status: PurchaseOrderStatus.CONFIRMED,
        paymentTermType: o.supplier.paymentTermType,
        paymentTermDays: o.supplier.paymentTermDays,
        subtotal: o.subtotal,
        taxAmount: o.taxAmount,
        total: o.total,
        paidAmount: o.paidAmount,
        items: { create: o.items },
      },
    });
  }
}
