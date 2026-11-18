import type { Paginated, PaginationInput } from '@exam/shared';

export function paginate<T>(data: T[], total: number, input: PaginationInput): Paginated<T> {
  return { data, meta: { page: input.page, limit: input.limit, total } };
}

export function skipTake(input: PaginationInput): { skip: number; take: number } {
  return { skip: (input.page - 1) * input.limit, take: input.limit };
}
