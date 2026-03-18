const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');
const { generateReceipt } = require('../utils/pdfGenerator');
const fs = require('fs');

const router = express.Router();
const prisma = new PrismaClient();

// Generate receipt number
const generateReceiptNumber = () => {
  const date = new Date();
  const timestamp = date.getTime().toString().slice(-8);
  const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
  return `RCP-${timestamp}-${random}`;
};

// Create sale
router.post('/', authenticateToken, async (req, res) => {
  const transaction = await prisma.$transaction(async (tx) => {
    try {
      const { locationId, customerName, totalAmount, paymentMethod, items } = req.body;

      // Generate receipt number
      const receiptNumber = generateReceiptNumber();

      // Create sale
    const sale = await tx.sale.create({
    data: {
        receiptNumber,
        locationId,
        userId: req.user.id,
        customerName: customerName || null,
        customerPhone: req.body.customerPhone || null, // <-- Ensure this is captured
        totalAmount: parseFloat(totalAmount),
        paymentMethod,
        items: {
        create: items.map(item => ({
            productVariantId: item.productVariantId,
            quantity: parseInt(item.quantity),
            unitPrice: parseFloat(item.unitPrice),
            subtotal: parseFloat(item.subtotal)
        }))
        }
    },
        include: {
          items: {
            include: {
              productVariant: {
                include: {
                  product: {
                    select: { name: true, sku: true }
                  }
                }
              }
            }
          },
          location: { select: { name: true } },
          user: { select: { username: true } }
        }
      });

      // Update stock quantities
      for (const item of items) {
        await tx.productVariant.update({
          where: { id: item.productVariantId },
          data: {
            stockQuantity: {
              decrement: parseInt(item.quantity)
            }
          }
        });
      }

      return sale;
    } catch (error) {
      console.error('Create sale error:', error);
      throw error;
    }
  });

  try {
    // Generate PDF receipt
    const receiptPath = await generateReceipt(
      {
        receiptNumber: transaction.receiptNumber,
        createdAt: transaction.createdAt,
        locationName: transaction.location.name,
        cashierName: transaction.user.username,
        customerName: transaction.customerName,
        paymentMethod: transaction.paymentMethod,
        totalAmount: transaction.totalAmount
      },
      transaction.items
    );

    // Read PDF as base64
    const pdfBuffer = fs.readFileSync(receiptPath);
    const pdfBase64 = pdfBuffer.toString('base64');

    res.json({
      sale: transaction,
      receipt: pdfBase64
    });
  } catch (error) {
    console.error('Receipt generation error:', error);
    res.status(500).json({ error: 'Sale created but receipt generation failed' });
  }
});

// Get all sales
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { locationId, startDate, endDate } = req.query;

    const where = {};
    if (locationId) where.locationId = locationId;
    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = new Date(startDate);
      if (endDate) where.createdAt.lte = new Date(endDate);
    }

    const sales = await prisma.sale.findMany({
      where,
      include: {
        location: { select: { id: true, name: true } },
        user: { select: { username: true } },
        items: {
          include: {
            productVariant: {
              include: {
                product: { select: { name: true, sku: true } }
              }
            }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(sales);
  } catch (error) {
    console.error('Get sales error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get single sale
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const sale = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: {
        location: { select: { id: true, name: true } },
        user: { select: { username: true } },
        items: {
          include: {
            productVariant: {
              include: {
                product: { select: { name: true, sku: true } }
              }
            }
          }
        }
      }
    });

    if (!sale) {
      return res.status(404).json({ error: 'Sale not found' });
    }

    res.json(sale);
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;