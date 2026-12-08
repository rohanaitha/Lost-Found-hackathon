// middlewares/authMiddleware.js
import jwt from "jsonwebtoken";

/**
 * Verifies a JWT using the application's configured secret and validates that
 * the decoded payload contains a user id.
 */
export function verifyAuthToken(token) {
  if (!token || typeof token !== "string") {
    const err = new Error("No token, authorization denied");
    err.code = "NO_TOKEN";
    throw err;
  }

  const decoded = jwt.verify(
    token,
    process.env.JWT_SECRET || "defaultSecret"
  );

  if (!decoded || !decoded.id) {
    const err = new Error("Invalid token payload");
    err.code = "INVALID_PAYLOAD";
    throw err;
  }

  return decoded;
}

const authMiddleware = (req, res, next) => {
  // token usually comes as "Bearer <token>"
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({ msg: "No token, authorization denied" });
  }

  try {
    req.user = verifyAuthToken(token); // store user info in request
    next();
  } catch (err) {
    if (err?.code === "INVALID_PAYLOAD") {
      return res.status(401).json({ msg: "Invalid token payload" });
    }
    console.error(err);
    res.status(401).json({ msg: "Invalid or expired token" });
  }
};

export default authMiddleware;
