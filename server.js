const express = require("express");
const path = require("path");
const postgres = require("postgres");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;

// Lazy Database Connection Manager (prevents top-level serverless crashes)
let sql;

function getDb() {
  if (!sql) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL environment variable is missing in Vercel settings.");
    }
    sql = postgres(connectionString, {
      ssl: { rejectUnauthorized: false },
      connect_timeout: 10,
      max: 10
    });
  }
  return sql;
}

function isHandoverStatus(rawStatus) {
  const normalized = String(rawStatus || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  return normalized === "HNDTO STU" || normalized === "HND TO STU";
}

// Middleware Configuration
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static assets for local development
app.use(express.static(path.join(process.cwd(), "public")));
app.use(express.static(process.cwd()));

// --- Explicit Static File Fallback Routes for Vercel ---
app.get("/script.js", (req, res) => {
  res.sendFile(path.join(process.cwd(), "public", "script.js"), (err) => {
    if (err) res.sendFile(path.join(process.cwd(), "script.js"));
  });
});

app.get("/style.css", (req, res) => {
  res.sendFile(path.join(process.cwd(), "public", "style.css"), (err) => {
    if (err) res.sendFile(path.join(process.cwd(), "style.css"));
  });
});

app.get("/favicon.ico", (req, res) => {
  res.sendFile(path.join(process.cwd(), "public", "favicon.ico"), (err) => {
    if (err) {
      res.status(204).end();
    }
  });
});
// -----------------------------------------------------------------

const SIDEBAR_CATEGORIES = [
  { id: "soft-drinks", name: "Soft Drinks", type: "Soft", icon: "🥤" },
  { id: "bar-items", name: "Bar Items", type: "Bar", icon: "🍸" },
  { id: "kitchen-items", name: "Kitchen Items", type: "Kic", icon: "🍳" },
];

// API Routes
app.get("/api/categories", (req, res) => {
  res.json(SIDEBAR_CATEGORIES);
});

// Verify user code before entering the system
app.post("/api/verify-code", async (req, res) => {
  try {
    const db = getDb();
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({ success: false, error: "Code is required" });
    }

    const userResult = await db`
      SELECT "user", code FROM "user" WHERE code = ${code.trim()} LIMIT 1
    `;

    if (userResult && userResult.length > 0) {
      return res.json({
        success: true,
        user: userResult[0].user,
        code: userResult[0].code
      });
    } else {
      return res.status(401).json({ success: false, error: "Invalid code. Please try again." });
    }
  } catch (error) {
    console.error("Login Error:", error.message);
    res.status(500).json({ success: false, error: "Server error during login" });
  }
});

// Check active headcount/orders for a table session
app.get("/api/table-status/:tableNo", async (req, res) => {
  try {
    const db = getDb();
    const { tableNo } = req.params;

    const result = await db`
      SELECT headcount FROM ord_req
      WHERE table_no = ${tableNo}
        AND (billfinal = false OR billfinal IS NULL)
        AND headcount IS NOT NULL
        AND headcount > 0
      ORDER BY req_date DESC
      LIMIT 1
    `;

    if (result && result.length > 0) {
      return res.json({ success: true, headcount: result[0].headcount });
    } else {
      return res.json({ success: true, headcount: null });
    }
  } catch (error) {
    console.error("Table Status Error:", error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Fetch Pending KOTs grouped by req_no, including item-level status from ord_req.status
app.get("/api/pending-kots", async (req, res) => {
  try {
    const db = getDb();
    const rawUser = String(req.query.user || "").trim();
    const rawCode = String(req.query.code || "").trim();

    let filterUser = rawUser;
    let filterCode = rawCode;

    if (!filterUser && rawCode) {
      const userRows = await db`
        SELECT "user", code FROM "user" WHERE TRIM(code) = ${rawCode} LIMIT 1
      `;
      if (userRows && userRows.length > 0) {
        filterUser = String(userRows[0].user || "").trim();
        filterCode = String(userRows[0].code || "").trim();
      }
    }

    let rows;

    if (filterUser && filterCode) {
      rows = await db`
        SELECT
          ctid::text AS row_id,
          req_no,
          table_no,
          it_code,
          it_desc,
          item_size,
          qty,
          req_ok,
          COALESCE(NULLIF(TRIM(status), ''), CASE WHEN req_ok = true THEN 'READY' ELSE 'PENDING' END) AS status,
          pay_method,
          reach_time,
          req_date,
          "user"
        FROM ord_req
        WHERE UPPER(TRIM(COALESCE(status, ''))) <> 'SERVED'
          AND (
            LOWER(TRIM(COALESCE("user", ''))) = LOWER(TRIM(${filterUser}))
            OR TRIM(COALESCE("user", '')) = ${filterCode}
          )
        ORDER BY req_date DESC, req_no DESC
      `;
    } else if (filterUser) {
      rows = await db`
        SELECT
          ctid::text AS row_id,
          req_no,
          table_no,
          it_code,
          it_desc,
          item_size,
          qty,
          req_ok,
          COALESCE(NULLIF(TRIM(status), ''), CASE WHEN req_ok = true THEN 'READY' ELSE 'PENDING' END) AS status,
          pay_method,
          reach_time,
          req_date,
          "user"
        FROM ord_req
        WHERE UPPER(TRIM(COALESCE(status, ''))) <> 'SERVED'
          AND LOWER(TRIM(COALESCE("user", ''))) = LOWER(TRIM(${filterUser}))
        ORDER BY req_date DESC, req_no DESC
      `;
    } else if (filterCode) {
      rows = await db`
        SELECT
          ctid::text AS row_id,
          req_no,
          table_no,
          it_code,
          it_desc,
          item_size,
          qty,
          req_ok,
          COALESCE(NULLIF(TRIM(status), ''), CASE WHEN req_ok = true THEN 'READY' ELSE 'PENDING' END) AS status,
          pay_method,
          reach_time,
          req_date,
          "user"
        FROM ord_req
        WHERE UPPER(TRIM(COALESCE(status, ''))) <> 'SERVED'
          AND TRIM(COALESCE("user", '')) = ${filterCode}
        ORDER BY req_date DESC, req_no DESC
      `;
    } else {
      rows = await db`
        SELECT
          ctid::text AS row_id,
          req_no,
          table_no,
          it_code,
          it_desc,
          item_size,
          qty,
          req_ok,
          COALESCE(NULLIF(TRIM(status), ''), CASE WHEN req_ok = true THEN 'READY' ELSE 'PENDING' END) AS status,
          pay_method,
          reach_time,
          req_date,
          "user"
        FROM ord_req
        WHERE UPPER(TRIM(COALESCE(status, ''))) <> 'SERVED'
        ORDER BY req_date DESC, req_no DESC
      `;
    }

    const grouped = new Map();

    for (const row of rows) {
      const reqNo = String(row.req_no || "").trim();
      if (!reqNo) continue;

      const rawStatus = String(row.status || "PENDING").trim();
      const statusUpper = rawStatus.toUpperCase();
      const isServed = statusUpper === "SERVED";
      const isReady = isServed || row.req_ok === true || statusUpper === "READY";

      if (!grouped.has(reqNo)) {
        grouped.set(reqNo, {
          req_no: reqNo,
          table_no: row.table_no || "",
          pay_method: row.pay_method || "cash",
          reach_time: row.reach_time || "",
          req_date: row.req_date,
          user: row.user || "",
          req_ok: isReady,
          status: rawStatus,
          items: []
        });
      }

      const entry = grouped.get(reqNo);
      if (!isReady) {
        entry.req_ok = false;
      }

      entry.items.push({
        id: row.row_id || null,
        req_no: reqNo,
        it_code: row.it_code || "",
        it_desc: row.it_desc || "Item",
        item_size: row.item_size || "",
        qty: parseFloat(row.qty) || 1,
        req_ok: isReady,
        served: isServed,
        status: rawStatus // Preserves "Kitchen", "PENDING", "READY", "HNDTO STU", etc.
      });
    }

    return res.json({
      success: true,
      user: filterUser || null,
      kots: Array.from(grouped.values())
    });
  } catch (error) {
    console.error("Pending KOTs Error:", error.message);
    return res.status(500).json({ success: false, error: "Failed to load pending KOTs", details: error.message });
  }
});

// Mark a single KOT item as SERVED in ord_req.status (only allowed from HNDTO STU / HND TO STU)
app.patch("/api/kot/serve-item", async (req, res) => {
  try {
    const db = getDb();

    const { id, reqNo, itCode, itemName, itemSize, status } = req.body || {};
    const targetStatus = String(status || "SERVED").trim().toUpperCase();
    const cleanReqNo = String(reqNo || "").trim();
    const cleanCode = String(itCode || "").trim();
    const cleanName = String(itemName || "").trim();
    const cleanSize = String(itemSize || "").trim();

    if (targetStatus !== "SERVED") {
      return res.status(400).json({
        success: false,
        error: "Only SERVED status updates are supported on this endpoint."
      });
    }

    if (!id && !cleanReqNo && !cleanName && !cleanCode) {
      return res.status(400).json({ success: false, error: "Item identifier is required" });
    }

    let existing = [];

    // 1. Exact composite match inside the specific KOT ticket
    if (cleanReqNo && cleanCode) {
      existing = await db`
        SELECT ctid::text AS row_id, req_no, it_code, it_desc, item_size, status
        FROM ord_req
        WHERE TRIM(req_no) = ${cleanReqNo}
          AND TRIM(COALESCE(it_code, '')) = ${cleanCode}
          AND TRIM(COALESCE(item_size, '')) = ${cleanSize}
        LIMIT 1
      `;
    }

    // 2. Fallback match by req_no + description + size if it_code is absent
    if ((!existing || existing.length === 0) && cleanReqNo && cleanName) {
      existing = await db`
        SELECT ctid::text AS row_id, req_no, it_code, it_desc, item_size, status
        FROM ord_req
        WHERE TRIM(req_no) = ${cleanReqNo}
          AND LOWER(TRIM(COALESCE(it_desc, ''))) = LOWER(${cleanName})
          AND TRIM(COALESCE(item_size, '')) = ${cleanSize}
        LIMIT 1
      `;
    }

    // 3. Fallback to row_id (ctid::text) when req_no isn't available
    if ((!existing || existing.length === 0) && id) {
      existing = await db`
        SELECT ctid::text AS row_id, req_no, it_code, it_desc, item_size, status
        FROM ord_req
        WHERE ctid::text = ${String(id)}
        LIMIT 1
      `;
    }

    if (!existing || existing.length === 0) {
      return res.status(404).json({ success: false, error: "Matching KOT item not found" });
    }

    const target = existing[0];
    const currentUpper = String(target.status || "").trim().toUpperCase();

    if (currentUpper === "SERVED") {
      return res.json({
        success: true,
        status: "SERVED",
        updatedCount: 0,
        item: target
      });
    }

    if (!isHandoverStatus(target.status)) {
      return res.status(409).json({
        success: false,
        error: `Item status is ${target.status || "PENDING"}. Only HNDTO STU items can be marked SERVED.`
      });
    }

    const updated = await db`
      UPDATE ord_req
      SET status = 'SERVED',
          req_ok = true,
          time_ok = COALESCE(time_ok, NOW())
      WHERE ctid::text = ${target.row_id}
        AND UPPER(TRIM(COALESCE(status, ''))) <> 'SERVED'
      RETURNING ctid::text AS row_id, req_no, it_code, it_desc, item_size, status, time_ok
    `;

    if (!updated || updated.length === 0) {
      return res.status(404).json({ success: false, error: "Matching KOT item could not be updated" });
    }

    return res.json({
      success: true,
      status: "SERVED",
      updatedCount: updated.length,
      item: updated[0]
    });
  } catch (error) {
    console.error("Serve KOT Item Error:", error.message);
    return res.status(500).json({ success: false, error: "Failed to mark KOT item as served", details: error.message });
  }
});

// Mark multiple KOTs (same table group) as Ready (req_ok = true)
app.patch("/api/kots/ready-batch", async (req, res) => {
  try {
    const db = getDb();
    const reqNos = Array.isArray(req.body?.reqNos)
      ? req.body.reqNos.map(n => String(n || "").trim()).filter(Boolean)
      : [];

    if (reqNos.length === 0) {
      return res.status(400).json({ success: false, error: "reqNos array is required" });
    }

    const updated = await db`
      UPDATE ord_req
      SET req_ok = true,
          status = CASE
            WHEN UPPER(TRIM(COALESCE(status, ''))) = 'SERVED' THEN 'SERVED'
            WHEN UPPER(TRIM(COALESCE(status, ''))) = 'KITCHEN' THEN 'Kitchen'
            ELSE 'READY'
          END
      WHERE req_no = ANY(${reqNos})
      RETURNING req_no
    `;

    return res.json({ success: true, reqNos, updatedCount: updated.length });
  } catch (error) {
    console.error("Batch Mark KOT Ready Error:", error.message);
    return res.status(500).json({ success: false, error: "Failed to update KOT statuses", details: error.message });
  }
});

// Mark a single KOT as Ready (req_ok = true)
app.patch("/api/kots/:reqNo/ready", async (req, res) => {
  try {
    const db = getDb();
    const reqNo = String(req.params.reqNo || "").trim();

    if (!reqNo) {
      return res.status(400).json({ success: false, error: "reqNo is required" });
    }

    const updated = await db`
      UPDATE ord_req
      SET req_ok = true,
          status = CASE
            WHEN UPPER(TRIM(COALESCE(status, ''))) = 'SERVED' THEN 'SERVED'
            WHEN UPPER(TRIM(COALESCE(status, ''))) = 'KITCHEN' THEN 'Kitchen'
            ELSE 'READY'
          END
      WHERE req_no = ${reqNo}
      RETURNING req_no
    `;

    return res.json({ success: true, reqNo, updatedCount: updated.length });
  } catch (error) {
    console.error("Mark KOT Ready Error:", error.message);
    return res.status(500).json({ success: false, error: "Failed to update KOT status", details: error.message });
  }
});

// Fetch Stock Items with Category & Today Special Filtering
app.get("/api/stock-mast", async (req, res) => {
  try {
    const db = getDb();
    const { item_type, td_special } = req.query;

    let rows;

    if (item_type && td_special) {
      rows = await db`
        SELECT * FROM stock_mast
        WHERE LOWER(TRIM(item_type)) = LOWER(TRIM(${item_type}))
          AND LOWER(TRIM(CAST(td_special AS TEXT))) IN ('true', '1', 't', 'yes', 'y')
        ORDER BY LOWER(TRIM(it_desc)), item_size ASC
      `;
    } else if (td_special) {
      rows = await db`
        SELECT * FROM stock_mast
        WHERE LOWER(TRIM(CAST(td_special AS TEXT))) IN ('true', '1', 't', 'yes', 'y')
        ORDER BY LOWER(TRIM(it_desc)), item_size ASC
      `;
    } else if (item_type) {
      rows = await db`
        SELECT * FROM stock_mast
        WHERE LOWER(TRIM(item_type)) = LOWER(TRIM(${item_type}))
        ORDER BY LOWER(TRIM(it_desc)), item_size ASC
      `;
    } else {
      rows = await db`
        SELECT * FROM stock_mast
        ORDER BY LOWER(TRIM(it_desc)), item_size ASC
      `;
    }

    const groupedMap = new Map();

    rows.forEach((row) => {
      const name = String(row.it_desc || row.IT_DESC || "Unknown").trim();
      const cat = String(row.item_cat || row.ITEM_CAT || "General").trim();
      const pic = String(row.pic_link || row.PIC_LINK || "").trim();
      const type = String(row.item_type || row.ITEM_TYPE || "").trim();

      const rawSpecial = row.td_special ?? "";
      const specialVal = String(rawSpecial).toLowerCase().trim();
      const isTodaySpecial = ['true', '1', 't', 'yes', 'y'].includes(specialVal);

      const priceVal = parseFloat(row.it_uprise_sal || row.price || row.price_std) || 0;

      const variation = {
        it_code: String(row.it_code || "").trim(),
        item_size: String(row.item_size || "").trim(),
        price: priceVal,
        stock: parseFloat(row.stock_in_hnd || row.stock) || 0
      };

      if (!groupedMap.has(name)) {
        groupedMap.set(name, {
          item_name: name,
          item_cat: cat,
          pic_link: pic,
          item_type: type,
          price: priceVal,
          td_special: isTodaySpecial,
          variations: [variation]
        });
      } else {
        groupedMap.get(name).variations.push(variation);
      }
    });

    res.json(Array.from(groupedMap.values()));
  } catch (error) {
    console.error("Database Query Error:", error.message);
    res.status(500).json({ error: "Database Query Error", message: error.message });
  }
});

// Order Placement API
app.post("/api/place-order", async (req, res) => {
  try {
    const db = getDb();

    const {
      alreadyEntered,
      tableNo,
      headcount,
      head_count,
      phoneNo,
      items,
      table_no,
      teleno,
      phone,
      reachTime,
      paymentMethod,
      userCode,
      code
    } = req.body;

    const effectiveTableNo = alreadyEntered !== false ? (tableNo || table_no || "01") : "PRE-ORDER";
    const effectiveHeadcount = parseInt(headcount || head_count || 1) || 1;
    const effectivePhoneNo = phoneNo || teleno || phone || "";
    const effectiveReachTime = reachTime || "";
    const reqNo = `R${Date.now().toString().slice(-9)}`;
    const now = new Date();

    const targetCode = String(userCode || code || "").trim();
    let assignedUser = "System";

    if (targetCode) {
      const userResult = await db`
        SELECT "user" FROM "user" WHERE code = ${targetCode}
      `;
      if (userResult && userResult.length > 0) {
        assignedUser = userResult[0].user;
      }
    }

    const orderItems = (items && Array.isArray(items) && items.length > 0)
      ? items
      : [{ name: "General Order", it_code: "ORD01", size: "STD", qty: 1, price: 0 }];

    await db.begin(async (trx) => {
      for (const item of orderItems) {
        const safeReqNo = String(reqNo).substring(0, 50);
        const safeTableNo = String(effectiveTableNo).substring(0, 20);
        const safeHeadcount = effectiveHeadcount;
        const safeItCode = String(item.it_code || item.code || "ITEM").substring(0, 50);
        const safeSize = String(item.size || item.item_size || "STD").substring(0, 20);
        const safeQty = parseFloat(item.qty || item.quantity) || 1;
        const safeDesc = String(item.name || item.it_desc || "Item Description");
        const safePhone = String(effectivePhoneNo).replace(/\s+/g, '').substring(0, 20);
        const safeReachTime = String(effectiveReachTime).substring(0, 30);
        const safePayMethod = String(paymentMethod || 'cash').substring(0, 20);
        const safeUser = String(assignedUser).substring(0, 50);

        try {
          await trx`
            INSERT INTO ord_req (
              req_no, req_date, req_date1, table_no, headcount, it_code,
              item_size, qty, it_desc, req_ok, status, teleno, reach_time, pay_method, "user"
            )
            VALUES (
              ${safeReqNo}, ${now}, ${now}, ${safeTableNo}, ${safeHeadcount}, ${safeItCode},
              ${safeSize}, ${safeQty}, ${safeDesc}, ${false}, 'PENDING', ${safePhone},
              ${safeReachTime}, ${safePayMethod}, ${safeUser}
            )
          `;
        } catch (dbErr) {
          await trx`
            INSERT INTO ord_req (req_no, req_date, req_date1, table_no, it_code, item_size, qty, it_desc, req_ok, teleno, "user")
            VALUES (${safeReqNo}, ${now}, ${now}, ${safeTableNo}, ${safeItCode}, ${safeSize}, ${safeQty}, ${safeDesc}, ${false}, ${safePhone}, ${safeUser})
          `;
        }
      }
    });

    return res.json({ success: true, reqNo, user: assignedUser, message: "Order placed successfully!" });
  } catch (error) {
    console.error("Order Insertion Error:", error.message);
    return res.status(500).json({ success: false, error: "Failed to place order", details: error.message });
  }
});

// Root Fallback Route
app.get("/", (req, res) => {
  res.sendFile(path.join(process.cwd(), "index.html"), (err) => {
    if (err) {
      res.sendFile(path.join(process.cwd(), "public", "index.html"));
    }
  });
});

module.exports = app;

if (require.main === module) {
  app.listen(PORT, () => console.log(`Server running at http://localhost:${PORT}`));
}
