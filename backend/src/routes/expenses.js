const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Create expense
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { locationId, category, amount, description, date } = req.body;

    const expense = await prisma.expense.create({
      data: {
        locationId,
        userId: req.user.id,
        category,
        amount: parseFloat(amount),
        description: description || null,
        date: date ? new Date(date) : new Date()
      },
      include: {
        location: { select: { name: true } },
        user: { select: { username: true } }
      }
    });

    res.status(201).json(expense);
  } catch (error) {
    console.error('Create expense error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get all expenses
router.get('/', authenticateToken, async (req, res) => {
  try {
    const { locationId, startDate, endDate, category } = req.query;

    const where = {};
    if (locationId) where.locationId = locationId;
    if (category) where.category = category;
    if (startDate || endDate) {
      where.date = {};
      if (startDate) where.date.gte = new Date(startDate);
      if (endDate) where.date.lte = new Date(endDate);
    }

    const expenses = await prisma.expense.findMany({
      where,
      include: {
        location: { select: { id: true, name: true } },
        user: { select: { username: true } }
      },
      orderBy: { date: 'desc' }
    });

    res.json(expenses);
  } catch (error) {
    console.error('Get expenses error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Delete expense (Admin only)
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    // Check if user is admin
    if (req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only admins can delete expenses' });
    }

    await prisma.expense.delete({
      where: { id: req.params.id }
    });

    res.json({ message: 'Expense deleted successfully' });
  } catch (error) {
    console.error('Delete expense error:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;