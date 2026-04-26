import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import jwt from "jsonwebtoken";
import Database from "better-sqlite3";
import { Server } from "socket.io";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "very_secret_key_change_me";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true },
});

app.use(express.json({ limit: "12mb" }));

const dbPath = process.env.DB_PATH || path.join(__dirname, "shop.sqlite");
const db = new Database(dbPath);

db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    price REAL NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    image TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT NOT NULL,
    comment TEXT,
    status TEXT NOT NULL DEFAULT 'Новый',
    total REAL NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    price REAL NOT NULL,
    quantity INTEGER NOT NULL,
    image TEXT NOT NULL,
    FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE,
    FOREIGN KEY(product_id) REFERENCES products(id)
  );
`);

const productColumns = db.prepare("PRAGMA table_info(products)").all();
const hasIsDeletedColumn = productColumns.some((column) => column.name === "is_deleted");
if (!hasIsDeletedColumn) {
  db.exec("ALTER TABLE products ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0");
}

const hasAdmin = db.prepare("SELECT id FROM users WHERE username = ?").get("admin");
if (!hasAdmin) {
  db.prepare("INSERT INTO users (username, password) VALUES (?, ?)").run("admin", "admin123");
}

const productCount = db.prepare("SELECT COUNT(*) AS count FROM products").get();
if ((productCount?.count ?? 0) === 0) {
  const insertSeed = db.prepare(
    "INSERT INTO products (name, description, price, stock, image) VALUES (?, ?, ?, ?, ?)"
  );
  const seedProducts = [
    {
      name: "Смарт-часы Pulse X",
      description: "Легкие часы с отслеживанием сна, шагов и уведомлений.",
      price: 7990,
      stock: 14,
      image:
        "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=900&q=80",
    },
    {
      name: "Беспроводные наушники AirNova",
      description: "Активное шумоподавление и до 30 часов автономной работы.",
      price: 6590,
      stock: 21,
      image:
        "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=80",
    },
    {
      name: "Портативная колонка Wave Mini",
      description: "Компактная колонка с глубоким басом и защитой от влаги.",
      price: 4290,
      stock: 17,
      image:
        "https://images.unsplash.com/photo-1589003077984-894e133dabab?auto=format&fit=crop&w=900&q=80",
    },
    {
      name: "Рюкзак City Pack",
      description: "Универсальный городской рюкзак с отделением для ноутбука.",
      price: 3490,
      stock: 32,
      image:
        "https://images.unsplash.com/photo-1491637639811-60e2756cc1c7?auto=format&fit=crop&w=900&q=80",
    },
  ];
  seedProducts.forEach((item) => {
    insertSeed.run(item.name, item.description, item.price, item.stock, item.image);
  });
}

function mapProduct(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    price: row.price,
    stock: row.stock,
    image: row.image,
    createdAt: row.created_at,
  };
}

function mapOrder(row) {
  return {
    id: row.id,
    customerName: row.customer_name,
    phone: row.phone,
    address: row.address,
    comment: row.comment,
    status: row.status,
    total: row.total,
    createdAt: row.created_at,
  };
}

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Требуется авторизация" });
  }
  try {
    const token = auth.slice(7);
    const payload = jwt.verify(token, JWT_SECRET);
    req.admin = payload;
    return next();
  } catch {
    return res.status(401).json({ message: "Неверный токен" });
  }
}

function getOrderWithItems(orderId) {
  const orderRow = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!orderRow) {
    return null;
  }
  const itemRows = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
  return {
    ...mapOrder(orderRow),
    items: itemRows.map((item) => ({
      id: item.id,
      orderId: item.order_id,
      productId: item.product_id,
      productName: item.product_name,
      price: item.price,
      quantity: item.quantity,
      image: item.image,
    })),
  };
}

app.post("/api/admin/login", (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE username = ?").get(username);
  if (!user || user.password !== password) {
    return res.status(401).json({ message: "Неверный логин или пароль" });
  }
  const token = jwt.sign({ userId: user.id, username: user.username }, JWT_SECRET, { expiresIn: "1d" });
  return res.json({ token });
});

app.get("/api/admin/me", requireAdmin, (req, res) => {
  return res.json({ ok: true, username: req.admin.username });
});

app.get("/api/admin/stats", requireAdmin, (req, res) => {
  const ordersToday = db
    .prepare("SELECT COUNT(*) AS count FROM orders WHERE date(created_at, 'localtime') = date('now', 'localtime')")
    .get().count;
  const productsInStock = db
    .prepare("SELECT COALESCE(SUM(stock), 0) AS count FROM products WHERE is_deleted = 0")
    .get().count;
  const recentRows = db.prepare("SELECT * FROM orders ORDER BY datetime(created_at) DESC LIMIT 5").all();
  const recentOrders = recentRows.map((row) => ({ ...mapOrder(row), items: [] }));
  return res.json({ ordersToday, productsInStock, recentOrders });
});

app.get("/api/products", (req, res) => {
  const search = String(req.query.search || "").trim();
  const rows = search
    ? db
        .prepare("SELECT * FROM products WHERE is_deleted = 0 AND name LIKE ? ORDER BY datetime(created_at) DESC")
        .all(`%${search}%`)
    : db.prepare("SELECT * FROM products WHERE is_deleted = 0 ORDER BY datetime(created_at) DESC").all();
  return res.json(rows.map(mapProduct));
});

app.get("/api/products/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM products WHERE id = ? AND is_deleted = 0").get(req.params.id);
  if (!row) {
    return res.status(404).json({ message: "Товар не найден" });
  }
  return res.json(mapProduct(row));
});

app.post("/api/products", requireAdmin, (req, res) => {
  const { name, description, price, stock, image } = req.body;
  if (!name || !description || Number(price) < 0 || Number(stock) < 0 || !image) {
    return res.status(400).json({ message: "Проверьте поля товара" });
  }
  const result = db
    .prepare("INSERT INTO products (name, description, price, stock, image, updated_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)")
    .run(name, description, Number(price), Number(stock), image);
  io.emit("products:updated", { type: "created", id: result.lastInsertRowid });
  return res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.put("/api/products/:id", requireAdmin, (req, res) => {
  const { name, description, price, stock, image } = req.body;
  const exists = db.prepare("SELECT id FROM products WHERE id = ? AND is_deleted = 0").get(req.params.id);
  if (!exists) {
    return res.status(404).json({ message: "Товар не найден" });
  }
  db.prepare(
    "UPDATE products SET name = ?, description = ?, price = ?, stock = ?, image = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(name, description, Number(price), Number(stock), image, req.params.id);
  io.emit("products:updated", { type: "updated", id: Number(req.params.id) });
  return res.json({ ok: true });
});

app.patch("/api/products/:id/stock", requireAdmin, (req, res) => {
  const row = db.prepare("SELECT * FROM products WHERE id = ? AND is_deleted = 0").get(req.params.id);
  if (!row) {
    return res.status(404).json({ message: "Товар не найден" });
  }
  const stock = Number.isFinite(Number(req.body.stock))
    ? Math.max(0, Number(req.body.stock))
    : Math.max(0, row.stock + Number(req.body.delta || 0));
  db.prepare("UPDATE products SET stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(stock, req.params.id);
  io.emit("products:updated", { type: "stock", id: Number(req.params.id), stock });
  return res.json({ ok: true, stock });
});

app.delete("/api/products/:id", requireAdmin, (req, res) => {
  const result = db
    .prepare("UPDATE products SET is_deleted = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND is_deleted = 0")
    .run(req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ message: "Товар не найден" });
  }
  io.emit("products:updated", { type: "deleted", id: Number(req.params.id) });
  return res.json({ ok: true });
});

const createOrder = db.transaction((payload) => {
  const productGetter = db.prepare("SELECT * FROM products WHERE id = ? AND is_deleted = 0");
  const insertOrder = db.prepare(
    "INSERT INTO orders (customer_name, phone, address, comment, status, total, updated_at) VALUES (?, ?, ?, ?, 'Новый', ?, CURRENT_TIMESTAMP)"
  );
  const insertItem = db.prepare(
    "INSERT INTO order_items (order_id, product_id, product_name, price, quantity, image) VALUES (?, ?, ?, ?, ?, ?)"
  );
  const updateStock = db.prepare("UPDATE products SET stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");

  const preparedItems = payload.items.map((item) => {
    const product = productGetter.get(item.productId);
    if (!product) {
      throw new Error(`Товар #${item.productId} не найден`);
    }
    if (item.quantity <= 0) {
      throw new Error("Некорректное количество товара");
    }
    if (product.stock < item.quantity) {
      throw new Error(`Недостаточно товара: ${product.name}`);
    }
    return {
      product,
      quantity: Number(item.quantity),
    };
  });

  const total = preparedItems.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const result = insertOrder.run(payload.customerName, payload.phone, payload.address, payload.comment || "", total);
  const orderId = Number(result.lastInsertRowid);

  preparedItems.forEach((item) => {
    insertItem.run(orderId, item.product.id, item.product.name, item.product.price, item.quantity, item.product.image);
    updateStock.run(item.product.stock - item.quantity, item.product.id);
  });

  return orderId;
});

app.post("/api/orders", (req, res) => {
  const { customerName, phone, address, comment, items } = req.body;
  if (!customerName || !phone || !address || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: "Проверьте поля заказа" });
  }
  try {
    const orderId = createOrder({ customerName, phone, address, comment, items });
    const order = getOrderWithItems(orderId);
    if (!order) {
      return res.status(500).json({ message: "Ошибка создания заказа" });
    }
    io.to("admins").emit("order:new", {
      id: order.id,
      customerName: order.customerName,
      total: order.total,
      createdAt: order.createdAt,
    });
    io.emit("products:updated", { type: "order", orderId: order.id });
    return res.status(201).json({ message: "Заказ принят", orderId: order.id });
  } catch (error) {
    return res.status(400).json({ message: error.message || "Ошибка создания заказа" });
  }
});

app.get("/api/orders", requireAdmin, (req, res) => {
  const conditions = [];
  const params = [];
  if (req.query.status) {
    conditions.push("status = ?");
    params.push(String(req.query.status));
  }
  if (req.query.date) {
    conditions.push("date(created_at, 'localtime') = ?");
    params.push(String(req.query.date));
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = db.prepare(`SELECT * FROM orders ${where} ORDER BY datetime(created_at) DESC`).all(...params);
  const orders = rows.map((row) => ({ ...mapOrder(row), items: [] }));
  return res.json(orders);
});

app.get("/api/orders/:id", requireAdmin, (req, res) => {
  const order = getOrderWithItems(req.params.id);
  if (!order) {
    return res.status(404).json({ message: "Заказ не найден" });
  }
  return res.json(order);
});

app.patch("/api/orders/:id/status", requireAdmin, (req, res) => {
  const { status } = req.body;
  const allowed = ["Новый", "В работе", "Доставлен", "Отменён"];
  if (!allowed.includes(status)) {
    return res.status(400).json({ message: "Недопустимый статус" });
  }
  const result = db
    .prepare("UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .run(status, req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ message: "Заказ не найден" });
  }
  return res.json({ ok: true });
});

io.on("connection", (socket) => {
  const authToken = socket.handshake.auth?.token;
  if (authToken) {
    try {
      jwt.verify(authToken, JWT_SECRET);
      socket.join("admins");
    } catch {
      socket.disconnect(true);
    }
  }
});

const distPath = path.join(__dirname, "dist");
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.sendFile(path.join(distPath, "index.html"));
  });
} else {
  app.get("/", (req, res) => {
    res.status(200).send("Сначала соберите фронтенд: npm run build, затем перезапустите сервер.");
  });
}

server.listen(PORT, () => {
  console.log(`Server started: http://localhost:${PORT}`);
});
