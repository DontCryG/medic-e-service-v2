import { useState, useRef } from 'react';
import { Plus, Edit2, Trash2, Save, X, Search } from 'lucide-react';
import {
  useGangs,
  useAddGang,
  useUpdateGang,
  useDeleteGang,
  useFamilies,
  useAddFamily,
  useUpdateFamily,
  useDeleteFamily,
} from '../hooks/useGangsFamilies';
import { showConfirmDialog, showErrorAlert } from '@/utils/alert';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';

const groupSchema = z.object({
  name: z.string().trim().min(1, 'กรุณาระบุชื่อ'),
});

type GroupFormValues = z.infer<typeof groupSchema>;

interface GroupItem {
  id: string;
  name: string;
}

interface GroupSettingsCardProps {
  title: string;
  columnLabel: string;
  searchPlaceholder: string;
  inputPlaceholder: string;
  items: GroupItem[];
  isLoading: boolean;
  isSaving: boolean;
  isDeleting: boolean;
  onAddItem: (name: string) => Promise<unknown>;
  onUpdateItem: (payload: { id: string; name: string }) => Promise<unknown>;
  onDeleteItem: (id: string) => Promise<unknown>;
}

function GroupSettingsCard({
  title,
  columnLabel,
  searchPlaceholder,
  inputPlaceholder,
  items,
  isLoading,
  isSaving,
  isDeleting,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
}: GroupSettingsCardProps) {
  const processingRef = useRef(false);
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<GroupFormValues>({
    resolver: zodResolver(groupSchema),
    defaultValues: { name: '' },
  });

  const filtered = items.filter((item) =>
    item.name.toLowerCase().includes(search.toLowerCase())
  );

  const handleEdit = (item: GroupItem) => {
    setEditingId(item.id);
    reset({ name: item.name });
    setIsAdding(false);
  };

  const handleAdd = () => {
    setIsAdding(true);
    setEditingId(null);
    reset({ name: '' });
  };

  const cancelEdit = () => {
    setIsAdding(false);
    setEditingId(null);
  };

  const onSubmit = async (data: GroupFormValues) => {
    if (isSaving || processingRef.current) return;
    processingRef.current = true;
    try {
      if (editingId) {
        await onUpdateItem({ id: editingId, name: data.name });
      } else {
        await onAddItem(data.name);
      }
      setIsAdding(false);
      setEditingId(null);
    } catch (err: any) {
      console.error(err);
      showErrorAlert('เกิดข้อผิดพลาด', err.message);
    } finally {
      processingRef.current = false;
    }
  };

  const handleDelete = async (id: string) => {
    if (isDeleting || processingRef.current) return;
    processingRef.current = true;
    const result = await showConfirmDialog({
      title: 'คุณแน่ใจหรือไม่ว่าต้องการลบรายชื่อนี้?',
      text: 'ข้อมูลนี้จะถูกลบออกจากระบบอย่างถาวร',
      icon: 'warning',
      confirmButtonColor: '#ef4444',
      confirmButtonText: 'ยืนยันการลบ',
    });

    if (result.isConfirmed) {
      try {
        await onDeleteItem(id);
      } catch (err: any) {
        console.error(err);
        showErrorAlert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถลบรายการได้');
      } finally {
        processingRef.current = false;
      }
    } else {
      processingRef.current = false;
    }
  };

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
      <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
        <h2 className="text-xl font-bold text-slate-800 m-0 shrink-0">{title}</h2>
        <div className="flex flex-wrap gap-3 w-full sm:w-auto flex-1 justify-end">
          <div className="relative w-full sm:w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 -mt-[1px] text-slate-400" size={16} />
            <input
              type="text"
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full !pl-10 !pr-4 !py-2 bg-slate-50 border border-slate-200 rounded-md outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 text-sm transition-colors"
            />
          </div>
          <button
            type="button"
            onClick={handleAdd}
            disabled={isAdding || !!editingId}
            className="flex justify-end items-center gap-2 px-4 !py-2 bg-purple-600 text-white border-none rounded-md text-sm font-semibold cursor-pointer transition-colors hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus size={16} /> เพิ่ม
          </button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-center text-slate-500 py-8">กำลังโหลด...</p>
      ) : (
        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="overflow-x-auto">
            <form onSubmit={handleSubmit(onSubmit)}>
              <table className="w-full min-w-[500px] border-collapse text-left">
                <thead className="bg-slate-50">
                  <tr className="text-slate-500 text-sm">
                    <th className="p-3.5 font-semibold">{columnLabel}</th>
                    <th className="p-3.5 font-semibold w-[120px] text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {isAdding && (
                    <tr className="bg-slate-50 border-b border-slate-100">
                      <td className="p-3">
                        <input
                          type="text"
                          {...register('name')}
                          placeholder={inputPlaceholder}
                          className={`w-full px-3 !py-2 bg-white border ${errors.name ? 'border-red-400 bg-red-50' : 'border-slate-300'} rounded-md outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 text-sm`}
                        />
                        {errors.name && (
                          <span className="text-rose-500 text-xs mt-1 block">{errors.name.message}</span>
                        )}
                      </td>
                      <td className="p-3 text-right align-top">
                        <div className="flex gap-1.5 justify-end">
                          <button type="submit" aria-label="บันทึก" className="p-2 rounded-md bg-emerald-50 text-emerald-600 border-none hover:bg-emerald-100 cursor-pointer">
                            <Save size={16} />
                          </button>
                          <button type="button" aria-label="ยกเลิก" onClick={cancelEdit} className="p-2 rounded-md bg-red-50 text-red-500 border-none hover:bg-red-100 cursor-pointer">
                            <X size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                  {filtered.length > 0 ? (
                    filtered.map((item) => (
                      <tr key={item.id} className="border-b border-slate-100 hover:bg-slate-50/50">
                        {editingId === item.id ? (
                          <>
                            <td className="p-3">
                              <input
                                type="text"
                                {...register('name')}
                                className={`w-full px-3 !py-2 bg-white border ${errors.name ? 'border-red-400 bg-red-50' : 'border-slate-300'} rounded-md outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-500/10 text-sm`}
                              />
                              {errors.name && (
                                <span className="text-rose-500 text-xs mt-1 block">{errors.name.message}</span>
                              )}
                            </td>
                            <td className="p-3 text-right align-top">
                              <div className="flex gap-1.5 justify-end">
                                <button type="submit" aria-label="บันทึก" className="p-2 rounded-md bg-emerald-50 text-emerald-600 border-none hover:bg-emerald-100 cursor-pointer">
                                  <Save size={16} />
                                </button>
                                <button type="button" aria-label="ยกเลิก" onClick={cancelEdit} className="p-2 rounded-md bg-red-50 text-red-500 border-none hover:bg-red-100 cursor-pointer">
                                  <X size={16} />
                                </button>
                              </div>
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="p-4 text-slate-700 font-medium text-[0.95rem]">{item.name}</td>
                            <td className="p-4 text-right">
                              <div className="flex gap-1.5 justify-end">
                                <button
                                  type="button"
                                  aria-label={`แก้ไข ${item.name}`}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleEdit(item);
                                  }}
                                  disabled={isAdding || !!editingId}
                                  className="p-2 rounded-md bg-slate-100 text-slate-500 border-none hover:bg-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  <Edit2 size={16} />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`ลบ ${item.name}`}
                                  onClick={() => handleDelete(item.id)}
                                  disabled={isAdding || !!editingId}
                                  className="p-2 rounded-md bg-red-50 text-red-500 border-none hover:bg-red-100 cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                            </td>
                          </>
                        )}
                      </tr>
                    ))
                  ) : (
                    !isAdding && (
                      <tr>
                        <td colSpan={2} className="p-8 text-center text-slate-400 text-sm">
                          ไม่มีข้อมูล
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function GangFamilySettings() {
  const { data: gangs = [], isLoading: loadingGangs } = useGangs();
  const addGang = useAddGang();
  const updateGang = useUpdateGang();
  const deleteGang = useDeleteGang();

  const { data: families = [], isLoading: loadingFamilies } = useFamilies();
  const addFamily = useAddFamily();
  const updateFamily = useUpdateFamily();
  const deleteFamily = useDeleteFamily();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 animate-in fade-in duration-300">
      <GroupSettingsCard
        title="รายชื่อ Gang"
        columnLabel="ชื่อแก๊ง"
        searchPlaceholder="ค้นหาชื่อแก๊ง..."
        inputPlaceholder="ระบุชื่อแก๊ง..."
        items={gangs}
        isLoading={loadingGangs}
        isSaving={addGang.isPending || updateGang.isPending}
        isDeleting={deleteGang.isPending}
        onAddItem={(name) => addGang.mutateAsync(name)}
        onUpdateItem={(payload) => updateGang.mutateAsync(payload)}
        onDeleteItem={(id) => deleteGang.mutateAsync(id)}
      />
      <GroupSettingsCard
        title="รายชื่อ Family"
        columnLabel="ชื่อแฟมิลี่"
        searchPlaceholder="ค้นหาชื่อแฟมิลี่..."
        inputPlaceholder="ระบุชื่อแฟมิลี่..."
        items={families}
        isLoading={loadingFamilies}
        isSaving={addFamily.isPending || updateFamily.isPending}
        isDeleting={deleteFamily.isPending}
        onAddItem={(name) => addFamily.mutateAsync(name)}
        onUpdateItem={(payload) => updateFamily.mutateAsync(payload)}
        onDeleteItem={(id) => deleteFamily.mutateAsync(id)}
      />
    </div>
  );
}
