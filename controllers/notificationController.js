import Notification from "../models/Notification.js";


// 🔹 GET ALL
export const getNotifications = async (req, res) => {
  try {
    const userId = req.user?.id;

    const notifications = await Notification.find({ user: userId })
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      notifications,
    });

  } catch (err) {
    console.error("FETCH NOTIFICATIONS ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};


// 🔹 MARK ONE AS READ
export const markAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;

    await Notification.updateOne(
      { _id: id, user: userId },
      { read: true }
    );

    res.json({ success: true });

  } catch (err) {
    console.error("READ ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};


// 🔹 MARK ALL AS READ
export const markAllAsRead = async (req, res) => {
  try {
    const userId = req.user?.id;

    await Notification.updateMany(
      { user: userId, read: false },
      { read: true }
    );

    res.json({ success: true });

  } catch (err) {
    console.error("READ ALL ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};


// 🔹 DELETE ONE
export const deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;

    await Notification.deleteOne({
      _id: id,
      user: userId,
    });

    res.json({ success: true });

  } catch (err) {
    console.error("DELETE ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};


// 🔹 CLEAR ALL
export const clearAllNotifications = async (req, res) => {
  try {
    const userId = req.user?.id;

    await Notification.deleteMany({ user: userId });

    res.json({ success: true });

  } catch (err) {
    console.error("CLEAR ALL ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};