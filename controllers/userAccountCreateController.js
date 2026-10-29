import { createAccount } from "../services/payvesselAccountCreation.js";
import accountDetails from "../models/userAccountDetail.js";

const friendlyMessage = (response) => {
  const text = JSON.stringify(response?.detail || "").toLowerCase();
  if (text.includes("duplicate")) return "This NIN is already linked to another account. Check the number or contact support.";
  if (response?.httpStatus === 400) return "We couldn't verify the details provided. Please check them and try again.";
  return "We couldn't create your account right now. Please try again shortly.";
};

export const createController = async (req, res) => {
  try {
    // 1️⃣ Check if account already exists
    const existingAccount = await accountDetails.findOne({ user: req.user.id });
    if (existingAccount) {
      return res.status(409).json({ message: "Account details already exist" });
    }

    // 2️⃣ Build user full name
    const nin = String(req.body?.nin ?? "").trim();
    if (nin && !/^\d{11}$/.test(nin)) {
      return res.status(400).json({ message: "NIN must be exactly 11 digits" });
    }

    const name = `${req.user.firstName} ${req.user.lastName}`;

    // 3️⃣ Call Payvessel API
    const response = await createAccount(req.user.email, name, req.user.phoneNumber, nin);

    // 4️⃣ Validate API response
    if (!response || response.failed) {
      return res.status(422).json({
        message: friendlyMessage(response),
        
        
      });
    }
    if (response.status < 200 || response.status >= 300 || !response.data?.banks?.length) {
      return res.status(422).json({
        message: "We couldn't create your account right now. Please try again shortly.",
        
        
      });
    }

    // 5️⃣ Extract first bank account info
    const bankInfo = response.data.banks[0];
    const accountNumber = bankInfo.accountNumber || bankInfo.account_number;
    const bankName = bankInfo.bankName || bankInfo.bank_name;
    if (!accountNumber) {
      console.error("PayVessel banks[0]:", JSON.stringify(bankInfo));
      return res.status(422).json({
        message: "We couldn't create your account right now. Please try again shortly.",
        
      });
    }

    // 6️⃣ Save to database
    await accountDetails.create({
      user: req.user.id,
      account: accountNumber,
      bank: bankName,
    });

    // 7️⃣ Return success response
    return res.status(201).json({ account: accountNumber, bank: bankName, limited: !nin });

  } catch (err) {
    console.error("Account creation error:", err.message);
    return res.status(500).json({ message: "Server error occurred while creating account" });
  }
};