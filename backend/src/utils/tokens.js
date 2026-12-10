import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export const signToken = (payload, expiresIn = config.jwtExpiresIn) =>
  jwt.sign(payload, config.jwtSecret, { expiresIn });

// Only the algorithm this app signs with is accepted, so a token that asks for
// "none" or another algorithm is refused instead of trusted.
export const verifyToken = (token) =>
  jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
