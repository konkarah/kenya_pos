const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Get all products with variants
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { locationId, categoryId, search } = req.query;
    
    const where = {};
    if (categoryId) where.categoryId = categoryId;
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } }
      ];
    }

    const products = await prisma.product.findMany({
      where,
      include: {
        category: true,
        creator: { select: { username: true } },
        variants: {
          where: locationId ? { locationId } : {},
          include: {
            location: { select: { id: true, name: true } }
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(products);
  } catch (error) {
    console.error('Get products error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get single product
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const product = await prisma.product.findUnique({
      where: { id: req.params.id },
      include: {
        category: true,
        creator: { select: { username: true } },
        variants: {
          include: {
            location: { select: { id: true, name: true } }
          }
        }
      }
    });

    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }

    res.json(product);
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Create product (Admin and Employee)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { name, sku, buyPrice, sellPrice, categoryId, variants } = req.body;

    // Check if SKU exists
    const existing = await prisma.product.findUnique({ where: { sku } });
    if (existing) {
      return res.status(400).json({ error: 'SKU already exists' });
    }

    const product = await prisma.product.create({
      data: {
        name,
        sku,
        buyPrice: parseFloat(buyPrice),
        sellPrice: parseFloat(sellPrice),
        categoryId,
        createdById: req.user.id,
        variants: {
          create: variants.map(v => ({
            locationId: v.locationId,
            variantName: v.variantName || null,
            variantValue: v.variantValue || null,
            stockQuantity: parseInt(v.stockQuantity) || 0
          }))
        }
      },
      include: {
        category: true,
        variants: true
      }
    });

    res.status(201).json(product);
  } catch (error) {
    console.error('Create product error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Update product (Admin only)
router.put('/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const { name, sku, buyPrice, sellPrice, categoryId, variants } = req.body;

    const product = await prisma.product.update({
      where: { id: req.params.id },
      data: {
        name,
        sku,
        buyPrice: parseFloat(buyPrice),
        sellPrice: parseFloat(sellPrice),
        categoryId
      }
    });

    // update variants if provided
    if (variants && variants.length > 0) {
      for (const v of variants) {
        await prisma.productVariant.updateMany({
          where: {
            productId: req.params.id,
            locationId: v.locationId
          },
          data: {
            stockQuantity: parseInt(v.stockQuantity) || 0
          }
        });
      }
    }

    const updatedProduct = await prisma.product.findUnique({
      where: { id: req.params.id },
      include: {
        category: true,
        variants: {
          include: {
            location: { select: { id: true, name: true } }
          }
        }
      }
    });

    res.json(updatedProduct);
  } catch (error) {
    console.error('Update product error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Delete product (Admin only)
router.delete('/:id', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    await prisma.product.delete({
      where: { id: req.params.id }
    });

    res.json({ message: 'Product deleted successfully' });
  } catch (error) {
    console.error('Delete product error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Add variant to product
router.post('/:id/variants', authenticateToken, async (req, res) => {
  try {
    const { locationId, variantName, variantValue, stockQuantity } = req.body;

    const variant = await prisma.productVariant.create({
      data: {
        productId: req.params.id,
        locationId,
        variantName: variantName || null,
        variantValue: variantValue || null,
        stockQuantity: parseInt(stockQuantity) || 0
      },
      include: {
        location: { select: { id: true, name: true } }
      }
    });

    res.status(201).json(variant);
  } catch (error) {
    console.error('Add variant error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Update variant stock (Admin only)
router.put('/variants/:variantId/stock', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const { stockQuantity } = req.body;

    const variant = await prisma.productVariant.update({
      where: { id: req.params.variantId },
      data: { stockQuantity: parseInt(stockQuantity) },
      include: {
        product: true,
        location: { select: { id: true, name: true } }
      }
    });

    res.json(variant);
  } catch (error) {
    console.error('Update stock error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;