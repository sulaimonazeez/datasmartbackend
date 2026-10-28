// Customer virtual account. Thin wrapper kept so the existing controller keeps working.
import { createStaticVirtualAccount } from "./payvesselVirtualAccount.js";

export const createAccount = async (email, name, phoneNumber) =>
  createStaticVirtualAccount({ email, name, phoneNumber });
