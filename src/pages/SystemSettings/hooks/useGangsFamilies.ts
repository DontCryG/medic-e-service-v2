import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { api } from '@/lib/api';

export interface Gang {
  id: string;
  name: string;
  created_at: string;
}

export interface Family {
  id: string;
  name: string;
  created_at: string;
}

// --- Gangs ---
export const useGangs = () => {
  return useQuery({
    queryKey: ['gangs'],
    queryFn: async () => {
      const { data, error } = await supabase.from('gangs').select('*').order('name');
      if (error) throw error;
      return (data as Gang[]) || [];
    },
    staleTime: 60 * 1000,
  });
};

export const useAddGang = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => api.admin.groups.add('gang', name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['gangs'] }),
  });
};

export const useUpdateGang = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => api.admin.groups.update('gang', id, name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['gangs'] }),
  });
};

export const useDeleteGang = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.admin.groups.delete('gang', id);
      return true;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['gangs'] }),
  });
};

// --- Families ---
export const useFamilies = () => {
  return useQuery({
    queryKey: ['families'],
    queryFn: async () => {
      const { data, error } = await supabase.from('families').select('*').order('name');
      if (error) throw error;
      return (data as Family[]) || [];
    },
    staleTime: 60 * 1000,
  });
};

export const useAddFamily = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => api.admin.groups.add('family', name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['families'] }),
  });
};

export const useUpdateFamily = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => api.admin.groups.update('family', id, name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['families'] }),
  });
};

export const useDeleteFamily = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.admin.groups.delete('family', id);
      return true;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['families'] }),
  });
};
