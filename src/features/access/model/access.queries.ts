import { queryOptions } from '@tanstack/react-query';
import { accessApi } from './access.api';
import { queryClient } from '../../../shared/lib/query/client';
import { sameSessionScope } from './session-boundary';
import type { Session } from './types';
export const sessionOptions = queryOptions({
  queryKey: ['access', 'session'],
  queryFn: async ({ signal }) => {
    const session = await accessApi.session(signal);
    const previous = queryClient.getQueryData<Session | null>(['access', 'session']);
    if (previous && !sameSessionScope(previous, session)) {
      const nonSession = {
        predicate: (query: { queryKey: readonly unknown[] }) =>
          query.queryKey[0] !== 'access' || query.queryKey[1] !== 'session',
      };
      await queryClient.cancelQueries(nonSession);
      queryClient.removeQueries(nonSession);
    }
    return session;
  },
  retry: false,
  staleTime: 15000,
});
export const teamOptions = queryOptions({
  queryKey: ['access', 'team'],
  queryFn: ({ signal }) => accessApi.team(signal),
});
export const policyOptions = queryOptions({
  queryKey: ['access', 'policy'],
  queryFn: ({ signal }) => accessApi.policy(signal),
});
export const logsOptions = queryOptions({
  queryKey: ['access', 'logs'],
  queryFn: ({ signal }) => accessApi.logs(signal),
  refetchInterval: 30000,
});
export const mailboxOptions = queryOptions({
  queryKey: ['access', 'mailbox'],
  queryFn: ({ signal }) => accessApi.mailbox(signal),
  staleTime: 0,
});
