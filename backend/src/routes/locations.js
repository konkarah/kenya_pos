const express = require('express');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

// Get all locations
router.get('/', authenticateToken, async (req, res) => {
  try {
    const locations = await prisma.location.findMany({
      orderBy: { name: 'asc' }
    });
    res.json(locations);
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Create location (Admin only)
router.post('/', authenticateToken, requireRole(['ADMIN']), async (req, res) => {
  try {
    const { name, address, phone } = req.body;
    
    const location = await prisma.location.create({
      data: { name, address, phone }
    });
    
    res.status(201).json(location);
  } catch (error) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;