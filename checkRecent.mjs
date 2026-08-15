import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();
import User from "./models/UserDb.js";

await mongoose.connect(process.env.MONGO_URI);
const since = new Date(Date.now() - 30 * 60 * 1000); // last 30 min
const recent = await User.find({ createdAt: { $gte: since } }).sort({ createdAt: -1 }).select("email createdAt signupIp");
console.log("New signups in last 30 min:", recent.length);
recent.forEach(u => console.log(u.email, u.createdAt, u.signupIp));
process.exit(0);
