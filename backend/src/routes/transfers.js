const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();


// Create stock transfer
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { fromLocationId, toLocationId, productVariantId, quantity } = req.body;

    const qty = parseInt(quantity);

    if (!fromLocationId || !toLocationId || !productVariantId || !qty) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Check source variant
    const variant = await prisma.productVariant.findUnique({
      where: { id: productVariantId }
    });

    if (!variant) {
      return res.status(404).json({ error: 'Product variant not found' });
    }

    if (variant.stockQuantity < qty) {
      return res.status(400).json({ error: 'Insufficient stock at source location' });
    }

    const transfer = await prisma.stockTransfer.create({
      data: {
        fromLocationId,
        toLocationId,
        productVariantId,
        quantity: qty,
        transferredById: req.user.id,
        status: 'PENDING'
      },
      include: {
        fromLocation: { select: { name: true } },
        toLocation: { select: { name: true } },
        productVariant: {
          include: {
            product: { select: { name: true, sku: true } }
          }
        },
        transferredBy: { select: { username: true } }
      }
    });

    res.status(201).json(transfer);

  } catch (error) {
    console.error('Create transfer error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});


// Complete transfer (Admin only)
// Complete transfer (Admin only)
// Complete transfer (Admin only)
router.put('/:id/complete', authenticateToken, async (req, res) => {
  try {
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only admins can complete transfers' });
    }

    const transfer = await prisma.stockTransfer.findUnique({
      where: { id: req.params.id },
      include: {
        productVariant: {
          include: {
            product: true
          }
        }
      }
    });

    if (!transfer) {
      return res.status(404).json({ error: 'Transfer not found' });
    }

    if (transfer.status === 'COMPLETED') {
      return res.status(400).json({ error: 'Transfer already completed' });
    }

    if (transfer.status === 'CANCELLED') {
      return res.status(400).json({ error: 'Transfer is cancelled' });
    }

    // Check stock again before transfer
    const sourceVariant = await prisma.productVariant.findUnique({
      where: { id: transfer.productVariantId }
    });

    if (!sourceVariant) {
      return res.status(404).json({ error: 'Source product variant not found' });
    }

    if (sourceVariant.stockQuantity < transfer.quantity) {
      return res.status(400).json({ 
        error: 'Insufficient stock at source location',
        available: sourceVariant.stockQuantity,
        requested: transfer.quantity
      });
    }

    // Handle null values by using empty string instead of null
    // This is a common workaround for Prisma unique constraints
    const variantName = transfer.productVariant.variantName || '';
    const variantValue = transfer.productVariant.variantValue || '';

    // Execute transaction
    const result = await prisma.$transaction(async (tx) => {
      
      // Deduct stock from source using update (not updateMany for better error handling)
      const updatedSource = await tx.productVariant.update({
        where: { 
          id: transfer.productVariantId
        },
        data: {
          stockQuantity: {
            decrement: transfer.quantity
          }
        }
      });

      // Verify stock was sufficient (Prisma will throw if constraint fails, but we double-check)
      if (updatedSource.stockQuantity < 0) {
        throw new Error('Insufficient stock - negative balance would result');
      }

      // First, try to find if destination variant exists
      const existingDestination = await tx.productVariant.findFirst({
        where: {
          productId: transfer.productVariant.productId,
          locationId: transfer.toLocationId,
          variantName: variantName,
          variantValue: variantValue
        }
      });

      let destinationVariant;
      
      if (existingDestination) {
        // Update existing variant
        destinationVariant = await tx.productVariant.update({
          where: {
            id: existingDestination.id
          },
          data: {
            stockQuantity: {
              increment: transfer.quantity
            }
          }
        });
      } else {
        // Create new variant with non-null values
        destinationVariant = await tx.productVariant.create({
          data: {
            productId: transfer.productVariant.productId,
            locationId: transfer.toLocationId,
            variantName: variantName,
            variantValue: variantValue,
            stockQuantity: transfer.quantity
          }
        });
      }

      // Mark transfer as completed
      const updatedTransfer = await tx.stockTransfer.update({
        where: { id: req.params.id },
        data: { 
          status: 'COMPLETED',
          transferredAt: new Date()
        },
        include: {
          fromLocation: { select: { id: true, name: true } },
          toLocation: { select: { id: true, name: true } },
          productVariant: {
            include: {
              product: { select: { id: true, name: true, sku: true } }
            }
          },
          transferredBy: { select: { id: true, username: true } }
        }
      });

      return {
        transfer: updatedTransfer,
        sourceStockAfter: updatedSource.stockQuantity,
        destinationStockAfter: destinationVariant.stockQuantity
      };
    });

    res.json({
      message: 'Transfer completed successfully',
      data: result.transfer,
      stockUpdates: {
        sourceLocation: transfer.fromLocationId,
        destinationLocation: transfer.toLocationId,
        quantity: transfer.quantity,
        sourceStockAfter: result.sourceStockAfter,
        destinationStockAfter: result.destinationStockAfter
      }
    });

  } catch (error) {
    console.error('Complete transfer error:', error);
    
    // Handle specific error types
    if (error.code === 'P2025' || error.message.includes('Record to update not found')) {
      return res.status(400).json({ 
        error: 'Failed to update source stock - variant may have been modified',
        details: 'Please try again or check stock levels'
      });
    }
    
    if (error.message.includes('Insufficient stock')) {
      return res.status(400).json({ error: error.message });
    }
    
    if (error.code === 'P2002') {
      return res.status(400).json({ 
        error: 'Unique constraint violation',
        details: 'A variant with these attributes already exists'
      });
    }
    
    res.status(500).json({ 
      error: 'Server error while completing transfer',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});


// Get all transfers
router.get('/', authenticateToken, async (req, res) => {
  try {

    const { status } = req.query;

    const where = {};
    if (status) where.status = status;

    const transfers = await prisma.stockTransfer.findMany({
      where,
      include: {
        fromLocation: { select: { name: true } },
        toLocation: { select: { name: true } },
        productVariant: {
          include: {
            product: { select: { name: true, sku: true } }
          }
        },
        transferredBy: { select: { username: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(transfers);

  } catch (error) {
    console.error('Get transfers error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});


module.exports = router;