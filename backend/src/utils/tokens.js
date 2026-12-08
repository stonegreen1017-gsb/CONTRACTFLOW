import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export const signToken = (payload, expiresIn = config.jwtExpiresIn) =>
  jwt.sign(payload, config.jwtSecret, { expiresIn });

export const verifyToken = (token) => jwt.verify(token, config.jwtSecret);
