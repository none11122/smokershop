import {
  ChangeEvent,
  FormEvent,
  ReactNode,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { io, Socket } from "socket.io-client";
import brandLogo from "./assets/logo.svg";

type OrderStatus = "Новый" | "В работе" | "Доставлен" | "Отменён";

type Product = {
  id: number;
  name: string;
  description: string;
  price: number;
  stock: number;
  image: string;
  createdAt: string;
};

type CartItem = {
  productId: number;
  name: string;
  price: number;
  image: string;
  quantity: number;
};

type Order = {
  id: number;
  customerName: string;
  phone: string;
  address: string;
  comment: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  items: Array<{
    id: number;
    orderId: number;
    productId: number;
    productName: string;
    price: number;
    quantity: number;
    image: string;
  }>;
};

type DashboardStats = {
  ordersToday: number;
  productsInStock: number;
  recentOrders: Order[];
};

type NotificationItem = {
  id: number;
  customerName: string;
  total: number;
  createdAt: string;
};

const API_BASE = "/api";
const ADMIN_TOKEN_KEY = "shop_admin_token";
const CART_STORAGE_KEY = "shop_cart";
const BRAND_LOGO_SRC = brandLogo;

async function apiRequest<T>(path: string, init?: RequestInit, auth = false): Promise<T> {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY);
  const headers = new Headers(init?.headers ?? {});
  if (!headers.has("Content-Type") && init?.body) {
    headers.set("Content-Type", "application/json");
  }
  if (auth && token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!response.ok) {
    const errorData = (await response.json().catch(() => ({ message: "Ошибка запроса" }))) as {
      message?: string;
    };
    throw new Error(errorData.message ?? "Ошибка запроса");
  }
  return (await response.json()) as T;
}

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 }).format(
    amount
  );

const formatDateTime = (date: string) =>
  new Date(date).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

type CartContextValue = {
  items: CartItem[];
  addToCart: (product: Product) => void;
  updateQuantity: (productId: number, quantity: number) => void;
  removeFromCart: (productId: number) => void;
  clearCart: () => void;
  total: number;
  count: number;
};

const CartContext = createContext<CartContextValue | null>(null);

function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(() => {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    try {
      return JSON.parse(raw) as CartItem[];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
  }, [items]);

  const addToCart = (product: Product) => {
    setItems((prev) => {
      const existing = prev.find((item) => item.productId === product.id);
      if (existing) {
        return prev.map((item) =>
          item.productId === product.id
            ? { ...item, quantity: Math.min(item.quantity + 1, product.stock > 0 ? product.stock : 999) }
            : item
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          price: product.price,
          image: product.image,
          quantity: 1,
        },
      ];
    });
  };

  const updateQuantity = (productId: number, quantity: number) => {
    if (quantity <= 0) {
      setItems((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }
    setItems((prev) => prev.map((item) => (item.productId === productId ? { ...item, quantity } : item)));
  };

  const removeFromCart = (productId: number) => {
    setItems((prev) => prev.filter((item) => item.productId !== productId));
  };

  const clearCart = () => setItems([]);

  const total = useMemo(() => items.reduce((sum, item) => sum + item.price * item.quantity, 0), [items]);
  const count = useMemo(() => items.reduce((sum, item) => sum + item.quantity, 0), [items]);

  return (
    <CartContext.Provider value={{ items, addToCart, updateQuantity, removeFromCart, clearCart, total, count }}>
      {children}
    </CartContext.Provider>
  );
}

function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error("useCart должен использоваться внутри CartProvider");
  }
  return context;
}

function StoreHeader() {
  const { count } = useCart();
  return (
    <header className="border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
        <Link to="/" className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900">
          <img src={BRAND_LOGO_SRC} alt="Логотип SMOKERSHOP" className="h-35 w-27 object-contain" />
          <span>SMOKERSHOP</span>
        </Link>
        <div className="flex items-center gap-3 text-sm">
          <Link to="/cart" className="rounded-md border border-slate-200 px-3 py-2 text-slate-700 transition hover:bg-slate-100">
            Корзина ({count})
          </Link>
          <Link to="/admin/login" className="rounded-md bg-slate-900 px-3 py-2 font-medium text-white transition hover:bg-slate-700">
            Войти
          </Link>
        </div>
      </div>
    </header>
  );
}

function StoreHomePage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { addToCart } = useCart();

  const loadProducts = async () => {
    try {
      setLoading(true);
      const result = await apiRequest<Product[]>("/products");
      setProducts(result);
      setError(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Не удалось загрузить товары");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProducts();
    const socket = io({ transports: ["websocket"] });
    socket.on("products:updated", () => {
      void loadProducts();
    });
    return () => {
      socket.disconnect();
    };
  }, []);

  if (loading) {
    return <main className="mx-auto max-w-6xl px-4 py-16 sm:px-6">Загрузка товаров...</main>;
  }

  if (error) {
    return <main className="mx-auto max-w-6xl px-4 py-16 text-red-600 sm:px-6">{error}</main>;
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <section className="mb-10 space-y-3">
        <h1 className="flex items-center gap-3 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          <img src={BRAND_LOGO_SRC} alt="Логотип SMOKERSHOP" className="h-25 w-22 object-contain" />
          <span>SMOKERSHOP</span>
        </h1>
        <p className="max-w-2xl text-slate-600">Каталог товаров с быстрым оформлением заказа и онлайн-обновлением остатков.</p>
      </section>
      <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {products.map((product) => (
          <article key={product.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:-translate-y-0.5 hover:shadow-lg">
            <Link to={`/product/${product.id}`}>
              <img src={product.image} alt={product.name} className="h-52 w-full object-cover" />
            </Link>
            <div className="space-y-3 p-4">
              <Link to={`/product/${product.id}`} className="block text-lg font-semibold text-slate-900 transition hover:text-slate-700">
                {product.name}
              </Link>
              <div className="flex items-center justify-between">
                <span className="text-base font-medium text-slate-800">{formatCurrency(product.price)}</span>
                <span className="text-sm text-slate-500">Остаток: {product.stock}</span>
              </div>
              <button
                type="button"
                disabled={product.stock <= 0}
                onClick={() => addToCart(product)}
                className="w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {product.stock > 0 ? "В корзину" : "Нет в наличии"}
              </button>
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}

function ProductDetailsPage() {
  const { id } = useParams();
  const [product, setProduct] = useState<Product | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { addToCart } = useCart();

  useEffect(() => {
    if (!id) {
      return;
    }
    const loadProduct = async () => {
      try {
        setLoading(true);
        const data = await apiRequest<Product>(`/products/${id}`);
        setProduct(data);
        setError(null);
      } catch (requestError) {
        setError(requestError instanceof Error ? requestError.message : "Ошибка загрузки товара");
      } finally {
        setLoading(false);
      }
    };
    void loadProduct();
  }, [id]);

  if (loading) {
    return <main className="mx-auto max-w-4xl px-4 py-16 sm:px-6">Загрузка...</main>;
  }

  if (error || !product) {
    return <main className="mx-auto max-w-4xl px-4 py-16 text-red-600 sm:px-6">{error ?? "Товар не найден"}</main>;
  }

  return (
    <main className="mx-auto grid max-w-4xl gap-8 px-4 py-8 sm:px-6 md:grid-cols-2">
      <img src={product.image} alt={product.name} className="h-80 w-full rounded-xl border border-slate-200 object-cover" />
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{product.name}</h1>
          <p className="mt-2 text-slate-600">{product.description}</p>
        </div>
        <p className="text-2xl font-semibold text-slate-900">{formatCurrency(product.price)}</p>
        <p className="text-sm text-slate-500">На складе: {product.stock}</p>
        <button
          type="button"
          onClick={() => addToCart(product)}
          disabled={product.stock <= 0}
          className="rounded-md bg-slate-900 px-4 py-2 text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {product.stock > 0 ? "В корзину" : "Нет в наличии"}
        </button>
      </div>
    </main>
  );
}

function CartPage() {
  const { items, updateQuantity, removeFromCart, total } = useCart();

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <h1 className="mb-6 text-2xl font-bold">Корзина</h1>
      {items.length === 0 ? (
        <div className="space-y-4">
          <p className="text-slate-600">Корзина пуста.</p>
          <Link to="/" className="inline-block rounded-md bg-slate-900 px-4 py-2 text-white transition hover:bg-slate-700">
            Перейти в каталог
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <div key={item.productId} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[100px_1fr_auto] sm:items-center">
              <img src={item.image} alt={item.name} className="h-24 w-full rounded-md object-cover sm:w-24" />
              <div>
                <h2 className="text-lg font-semibold">{item.name}</h2>
                <p className="text-slate-600">{formatCurrency(item.price)}</p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" className="rounded border border-slate-300 px-3 py-1" onClick={() => updateQuantity(item.productId, item.quantity - 1)}>
                  -
                </button>
                <input
                  type="number"
                  min={1}
                  value={item.quantity}
                  onChange={(event) => updateQuantity(item.productId, Number(event.target.value))}
                  className="w-16 rounded border border-slate-300 px-2 py-1 text-center"
                />
                <button type="button" className="rounded border border-slate-300 px-3 py-1" onClick={() => updateQuantity(item.productId, item.quantity + 1)}>
                  +
                </button>
                <button type="button" className="rounded bg-red-100 px-3 py-1 text-red-700" onClick={() => removeFromCart(item.productId)}>
                  Удалить
                </button>
              </div>
            </div>
          ))}
          <div className="flex flex-col items-start justify-between gap-4 border-t border-slate-200 pt-4 sm:flex-row sm:items-center">
            <p className="text-xl font-bold">Итого: {formatCurrency(total)}</p>
            <Link to="/checkout" className="rounded-md bg-slate-900 px-4 py-2 text-white transition hover:bg-slate-700">
              Оформить заказ
            </Link>
          </div>
        </div>
      )}
    </main>
  );
}

function CheckoutPage() {
  const { items, clearCart, total } = useCart();
  const navigate = useNavigate();
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", address: "", comment: "" });

  if (items.length === 0 && !submitted) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <p className="text-slate-600">Корзина пуста. Добавьте товары перед оформлением заказа.</p>
      </main>
    );
  }

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      setLoading(true);
      await apiRequest<{ message: string }>(
        "/orders",
        {
          method: "POST",
          body: JSON.stringify({
            customerName: form.name,
            phone: form.phone,
            address: form.address,
            comment: form.comment,
            items: items.map((item) => ({ productId: item.productId, quantity: item.quantity })),
          }),
        },
        false
      );
      clearCart();
      setSubmitted(true);
      setError(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Ошибка оформления заказа");
    } finally {
      setLoading(false);
    }
  };

  if (submitted) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <h1 className="text-2xl font-bold">Заказ принят</h1>
        <p className="mt-2 text-slate-600">Спасибо! Мы свяжемся с вами в ближайшее время.</p>
        <button type="button" className="mt-6 rounded-md bg-slate-900 px-4 py-2 text-white" onClick={() => navigate("/")}>
          Вернуться в магазин
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="mb-6 text-2xl font-bold">Оформление заказа</h1>
      <form onSubmit={onSubmit} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Имя</span>
          <input required value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Телефон</span>
          <input required value={form.phone} onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Адрес</span>
          <input required value={form.address} onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Комментарий</span>
          <textarea value={form.comment} onChange={(event) => setForm((prev) => ({ ...prev, comment: event.target.value }))} className="min-h-24 w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <div className="flex items-center justify-between">
          <span className="font-semibold">Сумма: {formatCurrency(total)}</span>
          <button type="submit" disabled={loading} className="rounded-md bg-slate-900 px-4 py-2 text-white transition hover:bg-slate-700 disabled:bg-slate-500">
            {loading ? "Отправка..." : "Подтвердить заказ"}
          </button>
        </div>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
      </form>
    </main>
  );
}

function AdminLoginPage() {
  const [login, setLogin] = useState("admin");
  const [password, setPassword] = useState("admin123");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      setLoading(true);
      const data = await apiRequest<{ token: string }>("/admin/login", {
        method: "POST",
        body: JSON.stringify({ username: login, password }),
      });
      localStorage.setItem(ADMIN_TOKEN_KEY, data.token);
      setError(null);
      navigate("/admin");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Ошибка входа");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-[calc(100vh-80px)] max-w-md items-center px-4 py-8 sm:px-6">
      <form onSubmit={submit} className="w-full space-y-4 rounded-xl border border-slate-200 bg-white p-6">
        <h1 className="text-2xl font-bold">Вход в админ-панель</h1>
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Логин</span>
          <input value={login} onChange={(event) => setLogin(event.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Пароль</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2" />
        </label>
        <button type="submit" disabled={loading} className="w-full rounded-md bg-slate-900 px-4 py-2 text-white transition hover:bg-slate-700 disabled:bg-slate-500">
          {loading ? "Проверка..." : "Войти"}
        </button>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
      </form>
    </main>
  );
}

function AdminProtected({ children }: { children: ReactNode }) {
  const [checked, setChecked] = useState(false);
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token) {
      setChecked(true);
      setAuthorized(false);
      return;
    }
    const verify = async () => {
      try {
        await apiRequest<{ ok: boolean }>("/admin/me", undefined, true);
        setAuthorized(true);
      } catch {
        localStorage.removeItem(ADMIN_TOKEN_KEY);
        setAuthorized(false);
      } finally {
        setChecked(true);
      }
    };
    void verify();
  }, []);

  if (!checked) {
    return <main className="mx-auto max-w-6xl px-4 py-16 sm:px-6">Проверка доступа...</main>;
  }
  if (!authorized) {
    return <Navigate to="/admin/login" replace />;
  }
  return <>{children}</>;
}

function AdminLayout() {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [toast, setToast] = useState<NotificationItem | null>(null);
  const [showDropdown, setShowDropdown] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY);
    if (!token) {
      return;
    }
    const socket: Socket = io({ transports: ["websocket"], auth: { token } });
    socket.on("order:new", (payload: NotificationItem) => {
      setNotifications((prev) => [payload, ...prev].slice(0, 20));
      setUnread((prev) => prev + 1);
      setToast(payload);
      setTimeout(() => {
        setToast((prev) => (prev?.id === payload.id ? null : prev));
      }, 4500);
    });
    return () => {
      socket.disconnect();
    };
  }, []);

  const logout = () => {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    navigate("/admin/login");
  };

  const openOrderFromNotification = (orderId: number) => {
    setShowDropdown(false);
    setUnread(0);
    navigate(`/admin/orders?order=${orderId}`);
  };

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-4">
            <Link to="/admin" className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900">
              <img src={BRAND_LOGO_SRC} alt="Логотип SMOKERSHOP" className="h-35 w-27 object-contain" />
              <span>SMOKERSHOP ADMIN</span>
            </Link>
            <nav className="hidden items-center gap-3 text-sm sm:flex">
              <NavLink to="/admin" end className={({ isActive }) => (isActive ? "font-semibold text-slate-900" : "text-slate-500")}>
                Дашборд
              </NavLink>
              <NavLink to="/admin/products" className={({ isActive }) => (isActive ? "font-semibold text-slate-900" : "text-slate-500")}>
                Товары
              </NavLink>
              <NavLink to="/admin/orders" className={({ isActive }) => (isActive ? "font-semibold text-slate-900" : "text-slate-500")}>
                Заказы
              </NavLink>
            </nav>
          </div>
          <div className="relative flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setShowDropdown((prev) => !prev);
                setUnread(0);
              }}
              className="relative rounded-full border border-slate-300 p-2 transition hover:bg-slate-100"
              aria-label="Уведомления"
            >
              <span className="text-lg">🔔</span>
              {unread > 0 ? (
                <span className="absolute -right-2 -top-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">{unread}</span>
              ) : null}
            </button>
            {showDropdown ? (
              <div className="absolute right-0 top-12 z-20 max-h-72 w-80 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                <p className="px-2 py-2 text-sm font-semibold">Новые заказы</p>
                {notifications.length === 0 ? <p className="px-2 pb-2 text-sm text-slate-500">Пока пусто</p> : null}
                {notifications.map((notice) => (
                  <button
                    key={notice.id}
                    type="button"
                    onClick={() => openOrderFromNotification(notice.id)}
                    className="w-full rounded-md px-2 py-2 text-left text-sm transition hover:bg-slate-100"
                  >
                    Заказ #{notice.id} от {notice.customerName} на {formatCurrency(notice.total)}
                  </button>
                ))}
              </div>
            ) : null}
            <button type="button" onClick={logout} className="rounded-md border border-slate-300 px-3 py-2 text-sm transition hover:bg-slate-100">
              Выйти
            </button>
          </div>
        </div>
      </header>
      {toast ? (
        <button
          type="button"
          onClick={() => openOrderFromNotification(toast.id)}
          className="fixed right-4 top-20 z-30 rounded-lg bg-slate-900 px-4 py-3 text-left text-sm text-white shadow-lg transition hover:bg-slate-700"
        >
          <p className="font-semibold">Новый заказ #{toast.id}</p>
          <p className="text-slate-200">{toast.customerName} • {formatCurrency(toast.total)}</p>
        </button>
      ) : null}
      <main key={location.pathname + location.search} className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
        <Routes>
          <Route index element={<AdminDashboardPage />} />
          <Route path="products" element={<AdminProductsPage />} />
          <Route path="orders" element={<AdminOrdersPage />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function AdminDashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadStats = async () => {
      try {
        const data = await apiRequest<DashboardStats>("/admin/stats", undefined, true);
        setStats(data);
      } finally {
        setLoading(false);
      }
    };
    void loadStats();
  }, []);

  if (loading || !stats) {
    return <p>Загрузка статистики...</p>;
  }

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-bold">Дашборд</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Заказов сегодня</p>
          <p className="mt-1 text-3xl font-bold">{stats.ordersToday}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Товаров на складе</p>
          <p className="mt-1 text-3xl font-bold">{stats.productsInStock}</p>
        </div>
      </div>
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-semibold">Последние заказы</h2>
        <div className="mt-4 space-y-3">
          {stats.recentOrders.map((order) => (
            <div key={order.id} className="flex flex-col gap-1 border-b border-slate-100 pb-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span>
                #{order.id} - {order.customerName}
              </span>
              <span>{formatCurrency(order.total)}</span>
              <span className="text-slate-500">{formatDateTime(order.createdAt)}</span>
            </div>
          ))}
        </div>
      </section>
    </section>
  );
}

type ProductFormState = {
  name: string;
  price: string;
  description: string;
  stock: string;
  image: string;
};

const emptyProductForm: ProductFormState = {
  name: "",
  price: "",
  description: "",
  stock: "0",
  image: "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=800&q=80",
};

function AdminProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductFormState>(emptyProductForm);
  const [stockDraft, setStockDraft] = useState<Record<number, number>>({});

  const loadProducts = async (query = search) => {
    try {
      setLoading(true);
      const data = await apiRequest<Product[]>(`/products?search=${encodeURIComponent(query)}`);
      setProducts(data);
      setError(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProducts("");
  }, []);

  const openAddModal = () => {
    setEditingProduct(null);
    setForm(emptyProductForm);
    setModalOpen(true);
  };

  const openEditModal = (product: Product) => {
    setEditingProduct(product);
    setForm({
      name: product.name,
      price: String(product.price),
      description: product.description,
      stock: String(product.stock),
      image: product.image,
    });
    setModalOpen(true);
  };

  const onImageUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === "string") {
        setForm((prev) => ({ ...prev, image: result }));
      }
    };
    reader.readAsDataURL(file);
  };

  const submitProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const payload = {
      name: form.name,
      price: Number(form.price),
      description: form.description,
      stock: Number(form.stock),
      image: form.image,
    };
    try {
      if (editingProduct) {
        await apiRequest(`/products/${editingProduct.id}`, { method: "PUT", body: JSON.stringify(payload) }, true);
      } else {
        await apiRequest("/products", { method: "POST", body: JSON.stringify(payload) }, true);
      }
      setModalOpen(false);
      await loadProducts();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Ошибка сохранения");
    }
  };

  const deleteProduct = async (productId: number) => {
    const accepted = window.confirm("Удалить этот товар?");
    if (!accepted) {
      return;
    }
    try {
      await apiRequest(`/products/${productId}`, { method: "DELETE" }, true);
      await loadProducts();
      setError(null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Ошибка удаления товара");
    }
  };

  const adjustStock = async (productId: number, delta: number) => {
    await apiRequest(`/products/${productId}/stock`, { method: "PATCH", body: JSON.stringify({ delta }) }, true);
    await loadProducts();
  };

  const applyStockDraft = async (productId: number) => {
    const value = stockDraft[productId];
    if (!Number.isFinite(value)) {
      return;
    }
    await apiRequest(`/products/${productId}/stock`, { method: "PATCH", body: JSON.stringify({ stock: value }) }, true);
    await loadProducts();
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold">Редактор товаров</h1>
        <button type="button" onClick={openAddModal} className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white transition hover:bg-slate-700">
          + Добавить товар
        </button>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <input
            placeholder="Быстрый поиск по названию"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 sm:max-w-md"
          />
          <button type="button" onClick={() => void loadProducts()} className="rounded-md border border-slate-300 px-4 py-2 text-sm transition hover:bg-slate-100">
            Найти
          </button>
        </div>
        {loading ? <p>Загрузка...</p> : null}
        {error ? <p className="mb-3 text-sm text-red-600">{error}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-600">
                <th className="p-2">ID</th>
                <th className="p-2">Фото</th>
                <th className="p-2">Название</th>
                <th className="p-2">Цена</th>
                <th className="p-2">Остаток</th>
                <th className="p-2">Действия</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id} className="border-b border-slate-100">
                  <td className="p-2">{product.id}</td>
                  <td className="p-2">
                    <img src={product.image} alt={product.name} className="h-12 w-12 rounded object-cover" />
                  </td>
                  <td className="p-2">{product.name}</td>
                  <td className="p-2">{formatCurrency(product.price)}</td>
                  <td className="p-2">
                    <div className="flex items-center gap-2">
                      <button type="button" className="rounded border border-slate-300 px-2 py-1" onClick={() => void adjustStock(product.id, -1)}>
                        -
                      </button>
                      <input
                        type="number"
                        value={stockDraft[product.id] ?? product.stock}
                        onChange={(event) =>
                          setStockDraft((prev) => ({ ...prev, [product.id]: Number(event.target.value) }))
                        }
                        onBlur={() => void applyStockDraft(product.id)}
                        className="w-16 rounded border border-slate-300 px-2 py-1 text-center"
                      />
                      <button type="button" className="rounded border border-slate-300 px-2 py-1" onClick={() => void adjustStock(product.id, 1)}>
                        +
                      </button>
                    </div>
                  </td>
                  <td className="p-2">
                    <div className="flex items-center gap-2">
                      <button type="button" className="rounded bg-slate-100 px-2 py-1" onClick={() => openEditModal(product)}>
                        ✏️
                      </button>
                      <button type="button" className="rounded bg-red-100 px-2 py-1 text-red-700" onClick={() => void deleteProduct(product.id)}>
                        ❌
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={submitProduct} className="w-full max-w-lg space-y-3 rounded-xl bg-white p-5">
            <h2 className="text-xl font-semibold">{editingProduct ? "Редактировать товар" : "Добавить товар"}</h2>
            <label className="block space-y-1">
              <span className="text-sm">Название</span>
              <input required value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">Цена</span>
              <input required type="number" min={0} value={form.price} onChange={(event) => setForm((prev) => ({ ...prev, price: event.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">Описание</span>
              <textarea required value={form.description} onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))} className="min-h-24 w-full rounded-md border border-slate-300 px-3 py-2" />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">Количество</span>
              <input required type="number" min={0} value={form.stock} onChange={(event) => setForm((prev) => ({ ...prev, stock: event.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">Фото (файл или ссылка)</span>
              <input type="file" accept="image/*" onChange={onImageUpload} className="w-full rounded-md border border-slate-300 px-3 py-2" />
              <input value={form.image} onChange={(event) => setForm((prev) => ({ ...prev, image: event.target.value }))} className="w-full rounded-md border border-slate-300 px-3 py-2" />
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-md border border-slate-300 px-4 py-2">
                Отмена
              </button>
              <button type="submit" className="rounded-md bg-slate-900 px-4 py-2 text-white">
                Сохранить
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  );
}

function AdminOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [dateFilter, setDateFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [searchParams] = useSearchParams();

  const loadOrders = async () => {
    setLoading(true);
    const query = new URLSearchParams();
    if (statusFilter) {
      query.set("status", statusFilter);
    }
    if (dateFilter) {
      query.set("date", dateFilter);
    }
    const data = await apiRequest<Order[]>(`/orders?${query.toString()}`, undefined, true);
    setOrders(data);
    setLoading(false);
  };

  useEffect(() => {
    void loadOrders();
  }, [statusFilter, dateFilter]);

  useEffect(() => {
    const orderFromNotification = Number(searchParams.get("order"));
    if (Number.isFinite(orderFromNotification) && orderFromNotification > 0) {
      const loadSingleOrder = async () => {
        const data = await apiRequest<Order>(`/orders/${orderFromNotification}`, undefined, true);
        setSelectedOrder(data);
      };
      void loadSingleOrder();
    }
  }, [searchParams]);

  const changeStatus = async (orderId: number, status: OrderStatus) => {
    await apiRequest(`/orders/${orderId}/status`, { method: "PATCH", body: JSON.stringify({ status }) }, true);
    await loadOrders();
    if (selectedOrder?.id === orderId) {
      const fresh = await apiRequest<Order>(`/orders/${orderId}`, undefined, true);
      setSelectedOrder(fresh);
    }
  };

  const openOrder = async (orderId: number) => {
    const data = await apiRequest<Order>(`/orders/${orderId}`, undefined, true);
    setSelectedOrder(data);
  };

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold">Управление заказами</h1>
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded-md border border-slate-300 px-3 py-2">
            <option value="">Все статусы</option>
            <option value="Новый">Новый</option>
            <option value="В работе">В работе</option>
            <option value="Доставлен">Доставлен</option>
            <option value="Отменён">Отменён</option>
          </select>
          <input type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} className="rounded-md border border-slate-300 px-3 py-2" />
          <button type="button" onClick={() => void loadOrders()} className="rounded-md border border-slate-300 px-3 py-2 transition hover:bg-slate-100">
            Обновить
          </button>
        </div>
        {loading ? <p>Загрузка заказов...</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-600">
                <th className="p-2">ID</th>
                <th className="p-2">Клиент</th>
                <th className="p-2">Сумма</th>
                <th className="p-2">Дата</th>
                <th className="p-2">Статус</th>
                <th className="p-2">Действия</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id} className="border-b border-slate-100">
                  <td className="p-2">#{order.id}</td>
                  <td className="p-2">{order.customerName}</td>
                  <td className="p-2">{formatCurrency(order.total)}</td>
                  <td className="p-2">{formatDateTime(order.createdAt)}</td>
                  <td className="p-2">
                    <select
                      value={order.status}
                      onChange={(event) => void changeStatus(order.id, event.target.value as OrderStatus)}
                      className="rounded border border-slate-300 px-2 py-1"
                    >
                      <option value="Новый">Новый</option>
                      <option value="В работе">В работе</option>
                      <option value="Доставлен">Доставлен</option>
                      <option value="Отменён">Отменён</option>
                    </select>
                  </td>
                  <td className="p-2">
                    <button type="button" onClick={() => void openOrder(order.id)} className="rounded border border-slate-300 px-3 py-1 transition hover:bg-slate-100">
                      Открыть
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {selectedOrder ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Карточка заказа #{selectedOrder.id}</h2>
            <button type="button" onClick={() => setSelectedOrder(null)} className="rounded-md border border-slate-300 px-3 py-1">
              Закрыть
            </button>
          </div>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <p>
              <span className="font-medium">Клиент:</span> {selectedOrder.customerName}
            </p>
            <p>
              <span className="font-medium">Телефон:</span> {selectedOrder.phone}
            </p>
            <p className="sm:col-span-2">
              <span className="font-medium">Адрес:</span> {selectedOrder.address}
            </p>
            <p className="sm:col-span-2">
              <span className="font-medium">Комментарий:</span> {selectedOrder.comment || "-"}
            </p>
          </div>
          <h3 className="mt-4 font-semibold">Состав</h3>
          <div className="mt-2 space-y-2 text-sm">
            {selectedOrder.items.map((item) => (
              <div key={item.id} className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span>
                  {item.productName} x {item.quantity}
                </span>
                <span>{formatCurrency(item.price * item.quantity)}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-lg font-semibold">Итого: {formatCurrency(selectedOrder.total)}</p>
        </div>
      ) : null}
    </section>
  );
}

function NotFoundPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-20 text-center sm:px-6">
      <h1 className="text-3xl font-bold">Страница не найдена</h1>
      <Link to="/" className="mt-6 inline-block rounded-md bg-slate-900 px-4 py-2 text-white">
        На главную
      </Link>
    </main>
  );
}

function StoreLayout() {
  return (
    <div className="min-h-screen bg-slate-50">
      <StoreHeader />
      <Routes>
        <Route index element={<StoreHomePage />} />
        <Route path="product/:id" element={<ProductDetailsPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="checkout" element={<CheckoutPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </div>
  );
}

export default function App() {
  return (
    <CartProvider>
      <Routes>
        <Route path="/*" element={<StoreLayout />} />
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route
          path="/admin/*"
          element={
            <AdminProtected>
              <AdminLayout />
            </AdminProtected>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </CartProvider>
  );
}
