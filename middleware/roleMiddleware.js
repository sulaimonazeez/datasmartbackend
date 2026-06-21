export const isAdmin = (req, res, next) => {
  console.log("👑 role:", req.user?.role);

  if (req.user && req.user.role?.toLowerCase() === "admin") {
    next();
  } else {
    return res.status(403).json({ message: "Access denied: Admin only" });
  }
};