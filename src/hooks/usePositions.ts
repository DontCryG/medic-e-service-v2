import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { api } from '@/lib/api';
import { useAuthStore } from '@/store/authStore';

export interface Position {
  id: string;
  name: string;
  rank: number;
  oc_rate: number;
  ic_rate: number;
}

export const usePositions = () => {
  const { user } = useAuthStore();
  return useQuery({
    enabled: !!user,
    queryKey: ['positions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('positions')
        .select('*')
        .order('rank');

      if (error) throw error;
      return (data as Position[]) || [];
    },
    staleTime: 30 * 1000,
    gcTime: 15 * 60 * 1000,
  });
};

export const useAddPosition = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (position: Omit<Position, 'id'>) => {
      return api.admin.positions.add({
        name: position.name,
        rank: position.rank,
        oc_rate: position.oc_rate,
        ic_rate: position.ic_rate,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['positions'] });
    }
  });
};

export const useUpdatePosition = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (position: Position) => {
      return api.admin.positions.update({
        id: position.id,
        name: position.name,
        rank: position.rank,
        oc_rate: position.oc_rate,
        ic_rate: position.ic_rate,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['positions'] });
    }
  });
};

export const useDeletePosition = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.admin.positions.delete(id);
      return true;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['positions'] });
    }
  });
};

