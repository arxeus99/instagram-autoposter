/** Cliente mínimo de la API de Instagram (inicio de sesión de Instagram, graph.instagram.com). */

export class GraphError extends Error {
  readonly status: number;
  readonly code: number | null;
  readonly subcode: number | null;
  constructor(message: string, status: number, code: number | null = null, subcode: number | null = null) {
    super(message);
    this.name = "GraphError";
    this.status = status;
    this.code = code;
    this.subcode = subcode;
  }
  /** Token caducado o sin permisos: reintentar no sirve, hay que renovarlo. */
  get isAuthError(): boolean {
    return this.status === 401 || this.code === 190 || this.code === 10 || this.code === 200;
  }
}

export interface GraphDeps {
  baseUrl?: string;
  userId: string;
  token: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class GraphClient {
  private readonly baseUrl: string;
  private readonly userId: string;
  private readonly token: string;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Peticiones hechas con este cliente (los Workers gratuitos admiten pocas por ejecución). */
  requests = 0;

  constructor(deps: GraphDeps) {
    this.baseUrl = (deps.baseUrl ?? "https://graph.instagram.com/v23.0").replace(/\/$/, "");
    this.userId = deps.userId;
    this.token = deps.token;
    this.doFetch = deps.fetch ?? ((input, init) => fetch(input, init));
    this.sleep = deps.sleep ?? sleepReal;
  }

  private async call<T>(method: "GET" | "POST", path: string, params: Record<string, string> = {}): Promise<T> {
    this.requests += 1;
    const body = new URLSearchParams(params);
    const url = method === "GET" ? `${this.baseUrl}${path}?${body.toString()}` : `${this.baseUrl}${path}`;
    const res = await this.doFetch(url, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
      body: method === "POST" ? body : undefined,
    });
    const json = (await res.json().catch(() => null)) as { error?: { message?: string; code?: number; error_subcode?: number } } | null;
    if (!res.ok || json?.error) {
      const e = json?.error;
      throw new GraphError(e?.message ?? `Instagram respondió ${res.status}`, res.status, e?.code ?? null, e?.error_subcode ?? null);
    }
    return json as T;
  }

  /** Crea un contenedor de imagen (post, elemento de carrusel o historia) y devuelve su id. */
  async createImage(input: { imageUrl: string; caption?: string; carouselItem?: boolean; story?: boolean }): Promise<string> {
    const params: Record<string, string> = { image_url: input.imageUrl };
    if (input.caption) params.caption = input.caption;
    if (input.carouselItem) params.is_carousel_item = "true";
    if (input.story) params.media_type = "STORIES";
    return (await this.call<{ id: string }>("POST", `/${this.userId}/media`, params)).id;
  }

  /** Crea el contenedor de un reel (vídeo vertical) y devuelve su id. También sale en la parrilla del perfil. */
  async createReel(input: { videoUrl: string; caption: string }): Promise<string> {
    return (await this.call<{ id: string }>("POST", `/${this.userId}/media`, { media_type: "REELS", video_url: input.videoUrl, caption: input.caption, share_to_feed: "true" })).id;
  }

  async createCarousel(children: string[], caption: string): Promise<string> {
    return (await this.call<{ id: string }>("POST", `/${this.userId}/media`, { media_type: "CAROUSEL", children: children.join(","), caption })).id;
  }

  /** Espera a que Instagram termine de procesar la imagen o el vídeo (un reel tarda más: se le da hasta unos 100 s). */
  async waitUntilReady(containerId: string, tries = 10, everyMs = 3000): Promise<void> {
    for (let i = 0; i < tries; i++) {
      const { status_code: status } = await this.call<{ status_code?: string }>("GET", `/${containerId}`, { fields: "status_code" });
      if (status === "FINISHED") return;
      if (status === "ERROR" || status === "EXPIRED") throw new GraphError(`Instagram no pudo procesar la imagen (${status})`, 400);
      await this.sleep(everyMs);
    }
    throw new GraphError("Instagram tarda demasiado en procesar la imagen", 504);
  }

  async publish(containerId: string): Promise<string> {
    return (await this.call<{ id: string }>("POST", `/${this.userId}/media_publish`, { creation_id: containerId })).id;
  }

  /** Renueva un token de larga duración (válido 60 días; hay que renovarlo antes de que caduque y pasadas 24 h de su emisión). */
  static async refreshToken(token: string, doFetch: typeof fetch = (input, init) => fetch(input, init)): Promise<{ token: string; expiresInSeconds: number }> {
    const res = await doFetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
    const json = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: { message?: string; code?: number } } | null;
    if (!res.ok || !json?.access_token) throw new GraphError(json?.error?.message ?? `No se pudo renovar el token (${res.status})`, res.status, json?.error?.code ?? null);
    return { token: json.access_token, expiresInSeconds: json.expires_in ?? 0 };
  }
}
