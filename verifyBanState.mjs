import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();
import User from "./models/UserDb.js";

await mongoose.connect(process.env.MONGO_URI);
const sample = await User.findOne({ email: "tester1234@test.com" }).lean();
console.log(JSON.stringify(sample, null, 2));
process.exit(0);
