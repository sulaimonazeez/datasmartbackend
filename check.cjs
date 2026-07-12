const mongoose = require('mongoose');
require('dotenv').config();

async function checkSizes() {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  const stats = await db.command({ dbStats: 1, scale: 1024 });
  console.log('Total DB size (KB):', stats.dataSize);
  
  const collections = await db.listCollections().toArray();
  for (const col of collections) {
    const s = await db.command({ collStats: col.name, scale: 1024 });
    console.log(`${col.name}: ${s.size}KB (${s.count} docs)`);
  }
  process.exit(0);
}

checkSizes().catch(console.error);
