/**
 * One token bucket in Redis, shared by every running copy of the server.
 * The script refills from Redis's clock and takes one token, or reports how
 * long until a token may exist. A missing or failed store is the caller's
 * to allow.
 */

export type TokenDraw = {
  granted: boolean;
  /** Milliseconds until a token may exist. Negative: the bucket will not refill. */
  waitMs: number;
};

export type TokenRedis = {
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
};

const noted = new Set<string>();

export function noteStoreDown(kind: string, message: string): void {
  if (noted.has(kind)) return;
  noted.add(kind);
  console.error(message);
}

const SCRIPT = `
local key = KEYS[1]
local burst = tonumber(ARGV[1])
local per_minute = tonumber(ARGV[2])
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)

local data = redis.call('HMGET', key, 'tokens', 'updated')
local tokens = tonumber(data[1])
local updated = tonumber(data[2])
if not tokens or not updated then
  tokens = burst
  updated = now
end

local elapsed = now - updated
if elapsed > 0 and per_minute > 0 then
  local refill = math.floor(elapsed * per_minute * 1000 / 60000)
  if refill > 0 then
    local consumed = math.floor(refill * 60000 / (per_minute * 1000))
    tokens = math.min(burst, tokens + refill / 1000)
    if tokens >= burst then
      updated = now
    else
      updated = updated + consumed
    end
  end
end

local allowed = 0
local wait_ms = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  if per_minute <= 0 then
    wait_ms = -1
  else
    wait_ms = math.ceil((1 - tokens) * 60000 / per_minute)
  end
end

redis.call('HSET', key, 'tokens', string.format('%.8f', tokens), 'updated', tostring(math.floor(updated)))
local ttl = 120000
if per_minute > 0 then
  ttl = math.ceil(burst * 60000 / per_minute) + 60000
end
redis.call('PEXPIRE', key, ttl)
return { allowed, wait_ms }
`;

export function readTokenDraw(value: unknown): TokenDraw {
  if (!Array.isArray(value) || value.length < 2) {
    throw new Error("Unexpected rate-limit reply");
  }
  const allowed = Number(value[0]);
  const waitMs = Number(value[1]);
  if ((allowed !== 0 && allowed !== 1) || !Number.isFinite(waitMs)) {
    throw new Error("Unexpected rate-limit reply");
  }
  return { granted: allowed === 1, waitMs };
}

export async function drawSharedToken(
  redis: TokenRedis,
  key: string,
  burst: number,
  perMinute: number,
): Promise<TokenDraw> {
  const reply = await redis.eval(SCRIPT, [key], [String(burst), String(perMinute)]);
  return readTokenDraw(reply);
}
