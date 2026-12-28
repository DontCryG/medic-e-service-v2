export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      accounting_logs: {
        Row: {
          amount: number
          created_at: string | null
          description: string | null
          discord_id: string | null
          id: string
          type: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string | null
          description?: string | null
          discord_id?: string | null
          id?: string
          type: string
        }
        Update: {
          amount?: number
          created_at?: string | null
          description?: string | null
          discord_id?: string | null
          id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounting_logs_discord_id_fkey"
            columns: ["discord_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["discord_id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_discord_id: string
          actor_name: string | null
          created_at: string
          details: Json | null
          id: string
          target_id: string | null
          target_type: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_discord_id: string
          actor_name?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          target_id?: string | null
          target_type: string
        }
        Update: {
          action?: string
          actor_discord_id?: string
          actor_name?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          target_id?: string | null
          target_type?: string
        }
        Relationships: []
      }
      duty_logs: {
        Row: {
          clock_in: string
          clock_out: string | null
          created_at: string
          discord_id: string
          duty_type: string | null
          granted_by: string | null
          id: string
          last_break_start: string | null
          status: string
          total_break_minutes: number | null
          total_duty_minutes: number | null
        }
        ComputedFields: never
        Insert: {
          clock_in?: string
          clock_out?: string | null
          created_at?: string
          discord_id: string
          duty_type?: string | null
          granted_by?: string | null
          id?: string
          last_break_start?: string | null
          status?: string
          total_break_minutes?: number | null
          total_duty_minutes?: number | null
        }
        Update: {
          clock_in?: string
          clock_out?: string | null
          created_at?: string
          discord_id?: string
          duty_type?: string | null
          granted_by?: string | null
          id?: string
          last_break_start?: string | null
          status?: string
          total_break_minutes?: number | null
          total_duty_minutes?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "fk_duty_logs_users"
            columns: ["discord_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["discord_id"]
          },
        ]
      }
      families: {
        Row: {
          created_at: string | null
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          name: string
        }
        Update: {
          created_at?: string | null
          id?: string
          name?: string
        }
        Relationships: []
      }
      gangs: {
        Row: {
          created_at: string | null
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          name: string
        }
        Update: {
          created_at?: string | null
          id?: string
          name?: string
        }
        Relationships: []
      }
      inventory_logs: {
        Row: {
          created_at: string | null
          description: string | null
          discord_id: string | null
          id: string
          item_name: string
          metadata: Json | null
          quantity: number
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          description?: string | null
          discord_id?: string | null
          id?: string
          item_name: string
          metadata?: Json | null
          quantity: number
          type: string
        }
        Update: {
          created_at?: string | null
          description?: string | null
          discord_id?: string | null
          id?: string
          item_name?: string
          metadata?: Json | null
          quantity?: number
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_logs_discord_id_fkey"
            columns: ["discord_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["discord_id"]
          },
        ]
      }
      leave_requests: {
        Row: {
          admin_comment: string | null
          approved_by: string | null
          created_at: string
          discord_id: string
          end_date: string
          id: string
          leave_type: string
          reason: string
          start_date: string
          status: string
        }
        ComputedFields: never
        Insert: {
          admin_comment?: string | null
          approved_by?: string | null
          created_at?: string
          discord_id: string
          end_date: string
          id?: string
          leave_type: string
          reason: string
          start_date: string
          status?: string
        }
        Update: {
          admin_comment?: string | null
          approved_by?: string | null
          created_at?: string
          discord_id?: string
          end_date?: string
          id?: string
          leave_type?: string
          reason?: string
          start_date?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "leave_requests_discord_id_fkey"
            columns: ["discord_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["discord_id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          discord_id: string
          id: string
          is_read: boolean
          link: string | null
          message: string
          title: string
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          discord_id: string
          id?: string
          is_read?: boolean
          link?: string | null
          message: string
          title: string
          type: string
        }
        Update: {
          created_at?: string
          discord_id?: string
          id?: string
          is_read?: boolean
          link?: string | null
          message?: string
          title?: string
          type?: string
        }
        Relationships: []
      }
      personnel_history: {
        Row: {
          actor_discord_id: string | null
          actor_name: string | null
          created_at: string
          discord_id: string
          event_type: string
          id: string
          new_position_id: string | null
          new_position_name: string | null
          new_role: string | null
          previous_position_id: string | null
          previous_position_name: string | null
          previous_role: string | null
          reason: string | null
          source_leave_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_discord_id?: string | null
          actor_name?: string | null
          created_at?: string
          discord_id: string
          event_type: string
          id?: string
          new_position_id?: string | null
          new_position_name?: string | null
          new_role?: string | null
          previous_position_id?: string | null
          previous_position_name?: string | null
          previous_role?: string | null
          reason?: string | null
          source_leave_id?: string | null
        }
        Update: {
          actor_discord_id?: string | null
          actor_name?: string | null
          created_at?: string
          discord_id?: string
          event_type?: string
          id?: string
          new_position_id?: string | null
          new_position_name?: string | null
          new_role?: string | null
          previous_position_id?: string | null
          previous_position_name?: string | null
          previous_role?: string | null
          reason?: string | null
          source_leave_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "personnel_history_new_position_id_fkey"
            columns: ["new_position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personnel_history_previous_position_id_fkey"
            columns: ["previous_position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personnel_history_source_leave_id_fkey"
            columns: ["source_leave_id"]
            isOneToOne: false
            referencedRelation: "leave_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      positions: {
        Row: {
          created_at: string
          ic_rate: number | null
          id: string
          name: string
          oc_rate: number
          rank: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          ic_rate?: number | null
          id?: string
          name: string
          oc_rate?: number
          rank: number
        }
        Update: {
          created_at?: string
          ic_rate?: number | null
          id?: string
          name?: string
          oc_rate?: number
          rank?: number
        }
        Relationships: []
      }
      queue_manager_logs: {
        Row: {
          created_at: string | null
          discord_id: string
          duration_minutes: number | null
          end_time: string | null
          id: string
          start_time: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          discord_id: string
          duration_minutes?: number | null
          end_time?: string | null
          id?: string
          start_time: string
        }
        Update: {
          created_at?: string | null
          discord_id?: string
          duration_minutes?: number | null
          end_time?: string | null
          id?: string
          start_time?: string
        }
        Relationships: [
          {
            foreignKeyName: "queue_manager_logs_discord_id_fkey"
            columns: ["discord_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["discord_id"]
          },
        ]
      }
      queue_status: {
        Row: {
          discord_id: string
          manager_start_time: string | null
          remark: string | null
          status: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          discord_id: string
          manager_start_time?: string | null
          remark?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Update: {
          discord_id?: string
          manager_start_time?: string | null
          remark?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fk_queue_status_users"
            columns: ["discord_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["discord_id"]
          },
        ]
      }
      system_settings: {
        Row: {
          created_at: string | null
          description: string | null
          key: string
          type: string | null
          updated_at: string | null
          value: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          description?: string | null
          key: string
          type?: string | null
          updated_at?: string | null
          value: string
        }
        Update: {
          created_at?: string | null
          description?: string | null
          key?: string
          type?: string | null
          updated_at?: string | null
          value?: string
        }
        Relationships: []
      }
      users: {
        Row: {
          avatar_url: string | null
          created_at: string
          discord_id: string
          ic_name: string
          ic_phone: string | null
          position_id: string | null
          rehire_reason: string | null
          rehire_requested_at: string | null
          role: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          discord_id: string
          ic_name: string
          ic_phone?: string | null
          position_id?: string | null
          rehire_reason?: string | null
          rehire_requested_at?: string | null
          role?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          discord_id?: string
          ic_name?: string
          ic_phone?: string | null
          position_id?: string | null
          rehire_reason?: string | null
          rehire_requested_at?: string | null
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "users_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      bangkok_date: { Args: { ts: string }; Returns: string }
      calculate_salary_summary: {
        Args: { p_end_date: string; p_start_date: string }
        Returns: {
          agency_gacha: number
          coins: number
          discord_id: string
          gacha_ic: number
          gacha_premium: number
          gacha_promote: number
          ic_name: string
          ic_salary: number
          mentor_money: number
          oc_money: number
          oc_points: number
          position_name: string
          story_count: number
          story_money: number
          total_hours: number
          total_minutes: number
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
