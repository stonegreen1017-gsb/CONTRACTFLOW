import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { csrfProtect } from '../middleware/csrf.js';
import { asyncHandler, ApiError } from '../middleware/error.js';
import { parseId } from '../lib/params.js';
import { logAudit } from '../lib/audit.js';

export const clientsRouter = Router();

// The client list is office business.
clientsRouter.use(requireAuth, requireRole('admin'), csrfProtect);

function serialize(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
    notes: row.notes,
    contractCount: Number(row.contract_count ?? 0),
    openCount: Number(row.open_count ?? 0),
    lastDueDate: row.last_due_date || null,
    createdAt: row.created_at,
  };
}

const phone = z.string().trim().max(40).nullish();
const email = z.union([z.literal(''), z.string().trim().email('Enter a valid email')]).nullish();
const address = z.string().trim().max(500).nullish();
const notes = z.string().trim().max(2000).nullish();

const clientSchema = z.object({
  name: z.string().trim().min(1, 'Client name is required').max(120),
  phone,
  email,
  address,
  notes,
});

const clientUpdateSchema = clientSchema.partial();

// GET /api/clients - every client, with how much work they have had.
clientsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT cl.*,
              COUNT(c.id) FILTER (WHERE c.deleted_at IS NULL)::int AS contract_count,
              COUNT(c.id) FILTER (WHERE c.deleted_at IS NULL AND c.status <> 'completed')::int AS open_count,
              MAX(c.due_date) FILTER (WHERE c.deleted_at IS NULL) AS last_due_date
         FROM clients cl
         LEFT JOIN contracts c ON c.client_id = cl.id
        GROUP BY cl.id
        ORDER BY lower(cl.name)`
    );
    res.json({ clients: rows.map(serialize) });
  })
);

clientsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = clientSchema.parse(req.body);
    let rows;
    try {
      ({ rows } = await query(
        `INSERT INTO clients (name, phone, email, address, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [body.name, body.phone || null, body.email || null, body.address || null, body.notes || null, req.user.id]
      ));
    } catch (err) {
      if (err.code === '23505') throw new ApiError(409, 'A client with that name already exists');
      throw err;
    }
    await logAudit(req, {
      action: 'client_created',
      targetType: 'client',
      targetId: rows[0].id,
      summary: `Added client "${rows[0].name}"`,
    });
    res.status(201).json({ client: serialize(rows[0]) });
  })
);

clientsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Client');
    const body = clientUpdateSchema.parse(req.body);

    const { rows: existingRows } = await query('SELECT * FROM clients WHERE id = $1', [id]);
    const existing = existingRows[0];
    if (!existing) throw new ApiError(404, 'Client not found');

    let updated;
    try {
      updated = await withTransaction(async (client) => {
        const { rows } = await client.query(
          `UPDATE clients
              SET name = $2, phone = $3, email = $4, address = $5, notes = $6, updated_at = now()
            WHERE id = $1
            RETURNING *`,
          [
            id,
            body.name ?? existing.name,
            body.phone === undefined ? existing.phone : body.phone || null,
            body.email === undefined ? existing.email : body.email || null,
            body.address === undefined ? existing.address : body.address || null,
            body.notes === undefined ? existing.notes : body.notes || null,
          ]
        );
        const row = rows[0];
        // The name copied on each contract follows the client record, so the
        // contract list and the contract page can never show two names.
        if (row.name !== existing.name) {
          await client.query(
            'UPDATE contracts SET client_name = $2, updated_at = now() WHERE client_id = $1',
            [id, row.name]
          );
        }
        return row;
      });
    } catch (err) {
      if (err.code === '23505') throw new ApiError(409, 'A client with that name already exists');
      throw err;
    }

    await logAudit(req, {
      action: 'client_updated',
      targetType: 'client',
      targetId: id,
      summary: `Edited client "${updated.name}"`,
    });
    res.json({ client: serialize(updated) });
  })
);

// Deleting a client keeps every contract: the contract keeps its copied name.
clientsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, 'Client');
    const { rows } = await query('DELETE FROM clients WHERE id = $1 RETURNING name', [id]);
    if (!rows[0]) throw new ApiError(404, 'Client not found');
    await logAudit(req, {
      action: 'client_deleted',
      targetType: 'client',
      targetId: id,
      summary: `Deleted client "${rows[0].name}"`,
    });
    res.json({ ok: true });
  })
);

// One-time (repeatable) tidy-up: turn the client names already typed into
// contracts into client records, and link those contracts. The user starts
// this from the Clients page, so nothing changes behind their back.
clientsRouter.post(
  '/import',
  asyncHandler(async (req, res) => {
    const { rows: names } = await query(
      `SELECT DISTINCT trim(client_name) AS name
         FROM contracts
        WHERE client_id IS NULL AND deleted_at IS NULL AND trim(client_name) <> ''`
    );

    let created = 0;
    for (const row of names) {
      const { rowCount } = await query(
        `INSERT INTO clients (name, created_by)
         VALUES ($1, $2)
         ON CONFLICT (lower(name)) DO NOTHING`,
        [row.name, req.user.id]
      );
      created += rowCount;
    }

    const { rowCount: linked } = await query(
      `UPDATE contracts c
          SET client_id = cl.id
         FROM clients cl
        WHERE c.client_id IS NULL
          AND c.deleted_at IS NULL
          AND lower(trim(c.client_name)) = lower(cl.name)`
    );

    await logAudit(req, {
      action: 'clients_imported',
      summary: `Linked ${linked} contract${linked === 1 ? '' : 's'} to clients (${created} new)`,
    });
    res.json({ created, linked });
  })
);
