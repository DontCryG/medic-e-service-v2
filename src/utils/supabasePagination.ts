export interface FetchAllOptions {
  maxPages?: number;
  orderBy?: string;
  skipDefaultOrder?: boolean;
}

export async function fetchAllRows<T = any>(
  queryBuilder: any,
  limit = 1000,
  options?: FetchAllOptions
): Promise<T[]> {
  const maxPages = options?.maxPages ?? 50;
  let orderedQuery = queryBuilder;
  if (!options?.skipDefaultOrder && typeof queryBuilder?.order === 'function') {
    orderedQuery = queryBuilder.order(options?.orderBy ?? 'id', { ascending: true });
  }

  const allData: T[] = [];
  let from = 0;
  let to = limit - 1;
  let page = 0;

  while (page < maxPages) {
    const { data, error } = await orderedQuery.range(from, to);
    if (error) throw error;

    if (data && data.length > 0) {
      allData.push(...data);
      page++;
      if (data.length < limit) {
        break;
      }
      from += limit;
      to += limit;
    } else {
      break;
    }
  }

  return allData;
}
