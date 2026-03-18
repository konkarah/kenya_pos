const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Helper function to get date range
const getDateRange = (period, customStart, customEnd) => {
  if (customStart && customEnd) {
    return {
      startDate: new Date(customStart),
      endDate: new Date(customEnd)
    };
  }

  const now = new Date();
  let startDate = new Date();

  switch (period) {
    case 'daily':
      startDate.setHours(0, 0, 0, 0);
      break;
    case 'monthly':
      startDate.setDate(1);
      startDate.setHours(0, 0, 0, 0);
      break;
    case 'quarterly':
      const quarter = Math.floor(now.getMonth() / 3);
      startDate = new Date(now.getFullYear(), quarter * 3, 1);
      break;
    case 'semi-annually':
      const half = now.getMonth() < 6 ? 0 : 6;
      startDate = new Date(now.getFullYear(), half, 1);
      break;
    case 'yearly':
      startDate = new Date(now.getFullYear(), 0, 1);
      break;
    default:
      startDate = new Date();
  }

  return { startDate, endDate: now };
};

// Sales report
// Sales report
router.get('/sales', authenticateToken, async (req, res) => {
  try {
    const { period, locationId, startDate: customStart, endDate: customEnd } = req.query;
    const { startDate, endDate } = getDateRange(period, customStart, customEnd);

    const where = {
      createdAt: {
        gte: startDate,
        lte: endDate
      }
    };

    if (locationId) where.locationId = locationId;

    const sales = await prisma.sale.findMany({
      where,
      include: {
        items: true,
        location: { select: { name: true } }
      }
    });

    const totalRevenue = sales.reduce((sum, sale) => sum + sale.totalAmount, 0);
    const totalTransactions = sales.length;
    const totalItems = sales.reduce((sum, sale) => 
      sum + sale.items.reduce((itemSum, item) => itemSum + item.quantity, 0), 0
    );

    // Sales by location
    const salesByLocation = await prisma.sale.groupBy({
      by: ['locationId'],
      where,
      _sum: { totalAmount: true },
      _count: true
    });

    // Top selling products - FIXED: Use only select, not include
    const topProducts = await prisma.saleItem.groupBy({
      by: ['productVariantId'],
      where: {
        sale: {
          createdAt: where.createdAt,
          ...(locationId && { locationId })
        }
      },
      _sum: { 
        quantity: true, 
        subtotal: true 
      },
      orderBy: {
        _sum: {
          quantity: 'desc'
        }
      },
      take: 10
    });

    // Get product details separately for top products
    const productVariantIds = topProducts.map(p => p.productVariantId);
    const productDetails = await prisma.productVariant.findMany({
      where: {
        id: { in: productVariantIds }
      },
      include: {
        product: {
          select: { 
            name: true, 
            sku: true 
          }
        }
      }
    });

    // Map product details to top products
    const topProductsWithDetails = topProducts.map(p => {
      const details = productDetails.find(d => d.id === p.productVariantId);
      return {
        product: details?.product || { name: 'Unknown', sku: 'Unknown' },
        quantity: p._sum.quantity || 0,
        revenue: p._sum.subtotal || 0
      };
    });

    // Get location names for salesByLocation
    const locationIds = salesByLocation.map(s => s.locationId);
    const locations = await prisma.location.findMany({
      where: {
        id: { in: locationIds }
      },
      select: {
        id: true,
        name: true
      }
    });

    res.json({
      period: { startDate, endDate },
      summary: {
        totalRevenue,
        totalTransactions,
        totalItems,
        averageTransactionValue: totalTransactions > 0 ? totalRevenue / totalTransactions : 0
      },
      salesByLocation: salesByLocation.map(s => {
        const location = locations.find(l => l.id === s.locationId);
        return {
          locationId: s.locationId,
          locationName: location?.name || 'Unknown',
          totalRevenue: s._sum.totalAmount || 0,
          transactionCount: s._count
        };
      }),
      topProducts: topProductsWithDetails
    });
  } catch (error) {
    console.error('Sales report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Expense report
router.get('/expenses', authenticateToken, async (req, res) => {
  try {
    const { period, locationId, startDate: customStart, endDate: customEnd } = req.query;
    const { startDate, endDate } = getDateRange(period, customStart, customEnd);

    const where = {
      date: {
        gte: startDate,
        lte: endDate
      }
    };

    if (locationId) where.locationId = locationId;

    const expenses = await prisma.expense.findMany({
      where,
      include: {
        location: { select: { name: true } }
      }
    });

    const totalExpenses = expenses.reduce((sum, exp) => sum + exp.amount, 0);

    // Expenses by category
    const expensesByCategory = await prisma.expense.groupBy({
      by: ['category'],
      where,
      _sum: { amount: true },
      _count: true
    });

    res.json({
      period: { startDate, endDate },
      summary: {
        totalExpenses,
        totalExpenseEntries: expenses.length
      },
      expensesByCategory: expensesByCategory.map(e => ({
        category: e.category,
        totalAmount: e._sum.amount || 0,
        count: e._count
      })),
      expenses
    });
  } catch (error) {
    console.error('Expense report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Profit report
router.get('/profit', authenticateToken, async (req, res) => {
  try {
    const { period, locationId, startDate: customStart, endDate: customEnd } = req.query;
    const { startDate, endDate } = getDateRange(period, customStart, customEnd);

    // Get sales
    const salesWhere = {
      createdAt: {
        gte: startDate,
        lte: endDate
      }
    };
    if (locationId) salesWhere.locationId = locationId;

    const sales = await prisma.sale.findMany({
      where: salesWhere,
      include: {
        items: {
          include: {
            productVariant: {
              include: {
                product: { select: { buyPrice: true } }
              }
            }
          }
        }
      }
    });

    // Get expenses
    const expenseWhere = {
      date: {
        gte: startDate,
        lte: endDate
      }
    };
    if (locationId) expenseWhere.locationId = locationId;

    const expenses = await prisma.expense.findMany({ where: expenseWhere });

    const totalRevenue = sales.reduce((sum, sale) => sum + sale.totalAmount, 0);
    const totalExpenses = expenses.reduce((sum, exp) => sum + exp.amount, 0);
    
    // Calculate COGS (Cost of Goods Sold)
    const cogs = sales.reduce((sum, sale) => {
      return sum + sale.items.reduce((itemSum, item) => {
        return itemSum + (item.productVariant.product.buyPrice * item.quantity);
      }, 0);
    }, 0);

    const grossProfit = totalRevenue - cogs;
    const netProfit = grossProfit - totalExpenses;

    res.json({
      period: { startDate, endDate },
      revenue: totalRevenue,
      cogs,
      grossProfit,
      operatingExpenses: totalExpenses,
      netProfit,
      profitMargin: totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0
    });
  } catch (error) {
    console.error('Profit report error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;