const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function main() {
  // Create admin user
  const hashedPassword = await bcrypt.hash('admin123', 10);
  const admin = await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      password: hashedPassword,
      role: 'ADMIN',
    },
  });

  // Create employee user
  const employeePassword = await bcrypt.hash('employee123', 10);
  const employee = await prisma.user.upsert({
    where: { username: 'employee' },
    update: {},
    create: {
      username: 'employee',
      password: employeePassword,
      role: 'EMPLOYEE',
    },
  });

  // Create locations
  const locations = [];
  const locationNames = ['Tmall branch', 'Valley Arcade branch', 'CBD branch', '⁠⁠Lavington Mall branch'];
  
  for (const name of locationNames) {
    const location = await prisma.location.upsert({
      where: { id: name.toLowerCase().replace(' ', '-') },
      update: {},
      create: {
        id: name.toLowerCase().replace(' ', '-'),
        name: name,
        address: `${name} Address`,
        phone: '+254 706 180765',
      },
    });
    locations.push(location);
  }

  // Create categories
  const categories = [];
  const categoryNames = ['Smartphones', 'Tablets', 'Accessories', 'Gaming', 'TV & Audio'];
  
  for (const name of categoryNames) {
    const category = await prisma.category.upsert({
      where: { name },
      update: {},
      create: { name },
    });
    categories.push(category);
  }

  console.log({ admin, employee, locations, categories });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });