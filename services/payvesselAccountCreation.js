import axios from "axios";
import dotenv from "dotenv";
import User from "../models/UserDb.js";
dotenv.config();

export const createAccount = async (email, name, phoneNumber, ) => {
  const PAYVSSEL_APIKEY = process.env.PAYVSSEL_APIKEY;
const PAYVSSEL_SECRETKEY = process.env.PAYVSSEL_SECRETKEY;
const BUSSINESS_ID = process.env.BUSSINESS_ID

const headers = {
  "api-key": PAYVSSEL_APIKEY,
  "api-secret": `Bearer ${PAYVSSEL_SECRETKEY}`,
  "Content-Type": "application/json"
};

const requestData = {
  email: email,
  name: name,
  phoneNumber: phoneNumber,
  bankcode: ["999991"],
  account_type: "STATIC",
  businessid: BUSSINESS_ID,
  nin: "26053502202"
};
  const isTest = process.env.PAYVESSEL_TEST_MODE === "true" && process.env.NODE_ENV !== "production";
  if (isTest) {
    const digits = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");
    requestData.nin = "26" + digits(9);
    requestData.bvn = digits(11);
    console.warn("TEST MODE: random NIN/BVN used", requestData.nin, requestData.bvn);
  }
  const baseUrl = process.env.PAYVESSEL_BASE_URL || "https://api.payvessel.com";
  try {
    const response = await axios.post(
      baseUrl + "/pms/api/external/request/customerReservedAccount/",
      requestData,
      { headers }
    );

    console.log("Response:", response.data);
    return response;
  } catch (error) {
    console.error("Error:", error.response?.data || error.message);
    return {
      failed: true,
      httpStatus: error.response?.status || null,
      detail: error.response?.data || error.message,
    };
  }
};
