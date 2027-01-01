import { Request, Response, NextFunction } from 'express';
import { getCache, setCache } from '../../utils/redisClient.js';

/**
 * Lowercases strings in a route or query parameter, preserving the structure of
 * arrays and objects so different kinds of values produce different cache keys.
 * @param value Parameter value to normalize
 */
const normalizeValue = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return value.toLowerCase();
  }
  if (Array.isArray(value)) {
    return value.map(normalizeValue);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, nested]) => [name, normalizeValue(nested)])
    );
  }
  return value;
};

/**
 * Builds a cache key from the matched route, its path parameters and the query
 * parameters that the route actually uses. Other query parameters are ignored.
 * @param req Incoming request, matched by an Express route
 * @param queryParams Names of the query parameters used by the route
 */
const buildCacheKey = (req: Request, queryParams: string[]): string => {
  const route: string =
    typeof req.route?.path === 'string'
      ? req.baseUrl + req.route.path
      : req.baseUrl + req.path;
  const params =
    req.params && Object.keys(req.params).length > 0
      ? normalizeValue(req.params)
      : {};
  const query = queryParams.map((name) => {
    const value = req.query?.[name];
    return [name, value === undefined ? null : [normalizeValue(value)]];
  });
  return (
    'cache:v2:' +
    JSON.stringify([
      route.length > 1 && route.endsWith('/')
        ? route.toLowerCase().slice(0, -1)
        : route.toLowerCase(),
      params,
      query,
    ])
  );
};

/**
 * Middleware to cache successful API responses using Redis and append Cache-Control headers.
 * @param durationSeconds Time in seconds to cache the response
 * @param queryParams Names of the query parameters that affect the response
 */
export const cacheResponse = (
  durationSeconds: number,
  queryParams: string[] = []
) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    // Only cache GET requests
    if (req.method !== 'GET') {
      return next();
    }

    try {
      // Create a unique cache key based on the route and known parameters
      const key = buildCacheKey(req, queryParams);
      const cachedData = await getCache(key);

      if (cachedData) {
        // Append Edge Cache-Control headers similar to worldmonitor-main
        res.setHeader('Cache-Control', 'public, max-age=' + durationSeconds);
        return res.status(200).json(cachedData);
      }

      // Override the res.json method to intercept and save the response
      const originalJson = res.json.bind(res);
      res.json = (body: any) => {
        if (res.statusCode === 200) {
          // Save to Redis asynchronously
          setCache(key, body, durationSeconds).catch((err: any) =>
            console.error('Cache save error for ' + key + ':', err)
          );

          // Append Edge Cache-Control headers
          res.setHeader('Cache-Control', 'public, max-age=' + durationSeconds);
        } else {
          // Errors must not be kept by Redis, browsers or CDNs
          res.setHeader('Cache-Control', 'no-store');
        }

        // Return original execution
        return originalJson(body);
      };

      next();
    } catch (error) {
      console.error('Cache middleware error:', error);
      next();
    }
  };
};
