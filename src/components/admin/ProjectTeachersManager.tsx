import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit2,
  ImagePlus,
  Plus,
  Save,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, sanitizeFirestoreDoc } from '../../firebase';
import { useAuth } from '../../context/AuthContext';
import { ProjectTeacher } from '../../types';

interface ProjectTeachersManagerProps {
  onNotice?: (message: string) => void;
}

const getInitials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'ZT';

const compressTeacherPhoto = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onerror = () => resolve(dataUrl);
      img.onload = () => {
        const maxSide = 600;
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const webp = canvas.toDataURL('image/webp', 0.84);
        const compressed =
          webp.startsWith('data:image/webp') && webp.length < dataUrl.length
            ? webp
            : canvas.toDataURL('image/jpeg', 0.84);
        resolve(compressed);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });

export const ProjectTeachersManager: React.FC<ProjectTeachersManagerProps> = ({
  onNotice,
}) => {
  const { userProfile } = useAuth();
  const [teachers, setTeachers] = useState<ProjectTeacher[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [profession, setProfession] = useState('');
  const [experience, setExperience] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [description, setDescription] = useState('');
  const [displayOrder, setDisplayOrder] = useState<string>('1');

  const [processingImage, setProcessingImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'projectTeachers'),
      (snap) => {
        const list: ProjectTeacher[] = [];
        snap.forEach((docSnap) => {
          list.push({ ...(docSnap.data() as ProjectTeacher), id: docSnap.id });
        });
        list.sort((a, b) => {
          const orderA = typeof a.displayOrder === 'number' ? a.displayOrder : 9999;
          const orderB = typeof b.displayOrder === 'number' ? b.displayOrder : 9999;
          if (orderA !== orderB) return orderA - orderB;
          return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
        });
        setTeachers(list);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to subscribe to projectTeachers:', err);
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const resetForm = (nextOrder?: number) => {
    setEditingId(null);
    setName('');
    setProfession('');
    setExperience('');
    setImageUrl('');
    setDescription('');
    setDisplayOrder(String(nextOrder ?? teachers.length + 1));
  };

  const handleSelectEdit = (teacher: ProjectTeacher) => {
    setEditingId(teacher.id);
    setName(teacher.name);
    setProfession(teacher.profession);
    setExperience(teacher.experience);
    setImageUrl(teacher.imageUrl || '');
    setDescription(teacher.description);
    setDisplayOrder(String(teacher.displayOrder ?? 1));
    setStatusFeedback(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatusFeedback({
        type: 'error',
        text: 'Please choose an image file (PNG, JPG, or WebP).',
      });
      e.target.value = '';
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setStatusFeedback({
        type: 'error',
        text: 'Please select an image smaller than 10 MB.',
      });
      e.target.value = '';
      return;
    }

    setProcessingImage(true);
    setStatusFeedback(null);
    try {
      const optimized = await compressTeacherPhoto(file);
      if (optimized.length > 750_000) {
        setStatusFeedback({
          type: 'error',
          text: 'Image is still too large after optimization. Please select a smaller photo or paste an image URL.',
        });
        return;
      }
      setImageUrl(optimized);
      setStatusFeedback({
        type: 'success',
        text: `Portrait "${file.name}" prepared and ready to save.`,
      });
    } catch (err: any) {
      setStatusFeedback({
        type: 'error',
        text: err?.message || 'Unable to process image file.',
      });
    } finally {
      setProcessingImage(false);
      e.target.value = '';
    }
  };

  const handleSaveTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanProfession = profession.trim();
    const cleanExperience = experience.trim();
    const cleanDescription = description.trim();
    const cleanImageUrl = imageUrl.trim();
    const parsedOrder = Number(displayOrder);

    if (!cleanName || !cleanProfession || !cleanExperience || !cleanDescription) {
      setStatusFeedback({
        type: 'error',
        text: 'Please fill in the teacher name, profession, experience, and brief description.',
      });
      return;
    }

    setSaving(true);
    setStatusFeedback(null);
    const now = new Date().toISOString();
    const existing = editingId ? teachers.find((t) => t.id === editingId) : undefined;
    const id = editingId || `teacher-${Date.now()}`;

    const payload: ProjectTeacher = {
      id,
      name: cleanName,
      profession: cleanProfession,
      experience: cleanExperience,
      imageUrl: cleanImageUrl,
      description: cleanDescription,
      displayOrder: Number.isFinite(parsedOrder) && parsedOrder > 0 ? parsedOrder : teachers.length + 1,
      createdBy: existing?.createdBy || userProfile?.userId || 'admin',
      createdByName: existing?.createdByName || userProfile?.fullName || 'Administrator',
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, 'projectTeachers', id), sanitizeFirestoreDoc(payload), {
        merge: true,
      });
      const msg = editingId
        ? `Updated "${cleanName}" in homepage showcase.`
        : `Added "${cleanName}" to the homepage left-to-right teachers showcase.`;
      setStatusFeedback({ type: 'success', text: msg });
      onNotice?.(msg);
      resetForm(editingId ? teachers.length + 1 : teachers.length + 2);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `projectTeachers/${id}`);
      setStatusFeedback({
        type: 'error',
        text: 'Failed to save teacher profile. Please try again.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTeacher = async (teacher: ProjectTeacher) => {
    try {
      await deleteDoc(doc(db, 'projectTeachers', teacher.id));
      if (editingId === teacher.id) {
        resetForm(Math.max(1, teachers.length));
      }
      setConfirmDeleteId(null);
      const msg = `Removed "${teacher.name}" from the homepage showcase.`;
      setStatusFeedback({ type: 'success', text: msg });
      onNotice?.(msg);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `projectTeachers/${teacher.id}`);
      setStatusFeedback({
        type: 'error',
        text: 'Could not delete teacher profile.',
      });
    }
  };

  return (
    <div className="rounded-2xl border border-blue-100 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 md:p-8 shadow-xs space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-blue-50 dark:border-slate-800">
        <div>
          <h2 className="font-serif text-xl font-bold text-blue-950 dark:text-white flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-red-600 dark:text-red-400" />
            <span>Project Teachers · Homepage Moving Showcase</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Add or edit Science Project faculty profiles below. Saved teachers automatically appear in the public homepage marquee moving left to right.
          </p>
        </div>
        <span className="font-mono text-xs font-bold text-blue-900 dark:text-blue-300 tabular-nums shrink-0">
          {teachers.length} {teachers.length === 1 ? 'Teacher' : 'Teachers'} Published
        </span>
      </div>

      {statusFeedback && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-3 ${
            statusFeedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
              : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {statusFeedback.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{statusFeedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusFeedback(null)}
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Dismiss status message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <form
        onSubmit={handleSaveTeacher}
        className="rounded-2xl border border-blue-200/80 dark:border-slate-700 bg-blue-50/40 dark:bg-slate-950/60 p-5 sm:p-6 space-y-5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-blue-950 dark:text-white uppercase tracking-wider text-[11px] flex items-center gap-1.5">
            {editingId ? (
              <>
                <Edit2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                <span>Editing Project Teacher Profile</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 text-red-600 dark:text-red-400" />
                <span>Add New Project Teacher</span>
              </>
            )}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={() => resetForm()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel Edit</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Portrait Upload & Preview Column */}
          <div className="lg:col-span-4 space-y-3">
            <label className="font-bold text-slate-700 dark:text-slate-300 block">
              Teacher Portrait Photo
            </label>
            <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="aspect-[4/3] w-full rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 flex items-center justify-center relative">
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt={name || 'Teacher portrait preview'}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover object-top"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 gap-2 p-4 text-center">
                    <div className="w-14 h-14 rounded-full bg-blue-900/10 dark:bg-blue-500/15 text-blue-900 dark:text-blue-300 flex items-center justify-center font-serif text-lg font-bold">
                      {name.trim() ? getInitials(name) : <ImagePlus className="w-6 h-6" />}
                    </div>
                    <span className="text-[11px]">Upload portrait photo or paste URL</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-950 dark:bg-blue-600 dark:hover:bg-blue-500 text-white font-semibold px-3 py-2 cursor-pointer transition-colors">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{processingImage ? 'Optimizing...' : 'Upload Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    disabled={processingImage}
                    className="sr-only"
                  />
                </label>
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
                  Or paste image URL
                </label>
                <input
                  type="text"
                  value={imageUrl.startsWith('data:') ? '' : imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="https://example.com/teacher-photo.jpg"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Fields Column */}
          <div className="lg:col-span-8 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Teacher Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Mr. A. M. Rizwan"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-slate-900 dark:text-slate-100 font-semibold focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Profession / Role *
                </label>
                <input
                  type="text"
                  required
                  value={profession}
                  onChange={(e) => setProfession(e.target.value)}
                  placeholder="e.g. Senior A/L Physics Lecturer"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Experience *
                </label>
                <input
                  type="text"
                  required
                  value={experience}
                  onChange={(e) => setExperience(e.target.value)}
                  placeholder="e.g. 14+ Years A/L Teaching Experience"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Display Order
                </label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={displayOrder}
                  onChange={(e) => setDisplayOrder(e.target.value)}
                  placeholder="1"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-slate-900 dark:text-slate-100 font-mono focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Brief Description *
              </label>
              <textarea
                rows={4}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Write a concise bio highlighting academic background, A/L stream specialization, and mentorship focus..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-slate-900 dark:text-slate-100 leading-relaxed focus:border-blue-600 focus:outline-none resize-y"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="submit"
                disabled={saving || processingImage}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-bold px-5 py-2.5 text-xs shadow-sm transition-colors"
              >
                <Save className="w-4 h-4" />
                <span>
                  {saving
                    ? 'Saving...'
                    : editingId
                    ? 'Save Teacher Changes'
                    : 'Add Teacher to Homepage'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Published Teachers Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-serif text-base font-bold text-blue-950 dark:text-white">
            Published Faculty Cards ({teachers.length})
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Synced live to the homepage left-to-right showcase
          </span>
        </div>

        {loading ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading project teachers...
          </div>
        ) : teachers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2">
            <p className="font-serif text-base font-bold text-slate-800 dark:text-slate-200">
              No Project Teachers Added Yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Use the form above to add faculty members with their portrait, profession, experience, and brief description. They will appear immediately in the moving homepage showcase.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {teachers.map((teacher) => (
              <div
                key={teacher.id}
                className={`rounded-2xl border overflow-hidden flex flex-col justify-between transition-colors ${
                  editingId === teacher.id
                    ? 'border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/30 dark:bg-blue-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950'
                }`}
              >
                <div>
                  <div className="aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800 overflow-hidden relative">
                    {teacher.imageUrl ? (
                      <img
                        src={teacher.imageUrl}
                        alt={teacher.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-blue-900 to-slate-900 text-white font-serif text-3xl font-bold">
                        {getInitials(teacher.name)}
                      </div>
                    )}
                    <span className="absolute top-2.5 left-2.5 rounded-md bg-slate-950/75 text-white px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums">
                      #{teacher.displayOrder ?? '—'}
                    </span>
                  </div>

                  <div className="p-4 space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-800 dark:text-blue-400">
                      {teacher.profession}
                    </p>
                    <h4 className="font-serif text-lg font-bold text-slate-950 dark:text-white leading-snug">
                      {teacher.name}
                    </h4>
                    <p className="font-mono text-[11px] font-semibold text-red-700 dark:text-red-400">
                      {teacher.experience}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3 pt-1">
                      {teacher.description}
                    </p>
                  </div>
                </div>

                <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/60 dark:bg-slate-900/50">
                  <button
                    type="button"
                    onClick={() => handleSelectEdit(teacher)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <Edit2 className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                    <span>Edit</span>
                  </button>

                  {confirmDeleteId === teacher.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDeleteTeacher(teacher)}
                        className="rounded-lg bg-red-600 hover:bg-red-700 text-white px-2.5 py-1.5 text-[11px] font-bold"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-2 py-1.5 text-[11px] font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(teacher.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/50 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 dark:text-red-400 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
