import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Languages,
  Loader2,
  Share2,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { PdfActions } from "@/features/pdf/PdfActions";
import { Button } from "@/components/ui/button";
import { getMyStory, setPublishConsent } from "@/features/orders/story.functions";
import { useLanguage } from "@/hooks/useLanguage";

export const Route = createFileRoute("/_authenticated/story/$orderId")({
  head: () => ({
    meta: [{ title: "قصتك المخصصة — كيدزي" }],
  }),
  component: StoryViewer,
});

function StoryViewer() {
  const { orderId } = Route.useParams();
  const fetchStory = useServerFn(getMyStory);
  const consentFn = useServerFn(setPublishConsent);
  const qc = useQueryClient();
  const { lang, toggleLang, t } = useLanguage();
  const [current, setCurrent] = useState(0);

  const { data: story, isLoading } = useQuery({
    queryKey: ["my-story", orderId],
    queryFn: () => fetchStory({ data: { orderId } }),
  });

  const consentMutation = useMutation({
    mutationFn: (consent: boolean) => consentFn({ data: { orderId, consent } }),
    onSuccess: (_d, consent) => {
      toast.success(
        consent
          ? "شكراً لك! وافقت على نشر قصتك ضمن «من أعمالنا» 💝"
          : "تم إلغاء موافقة النشر",
      );
      void qc.invalidateQueries({ queryKey: ["my-story", orderId] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "تعذر الحفظ"),
  });


  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!story) {
    return (
      <div className="min-h-screen">
        <Header />
        <div className="py-24 text-center text-muted-foreground">
          القصة غير موجودة
        </div>
        <Footer />
      </div>
    );
  }

  const pages = story.pages;
  const page = pages[current];
  const isBilingual = story.language === "bilingual";
  const hasEnglish =
    story.language === "en" || pages.some((p) => Boolean(p.text_en)) || isBilingual;
  const showEnglish = hasEnglish && lang === "en";
  const isUserApproved = !!story.approvedAt;
  const isAdminApproved = !!story.adminApprovedAt;

  return (
    <div className="min-h-screen">
      <Header />
      <main className="container mx-auto max-w-4xl px-4 py-10">
        <div className="text-center no-print">
          <span className="inline-flex items-center gap-2 rounded-full bg-secondary px-4 py-1.5 text-sm font-bold text-secondary-foreground">
            <Sparkles className="h-4 w-4" />
            حكاية {story.childName}
          </span>
          <h1 className="mt-3 font-display text-4xl font-extrabold">
            {story.title}
          </h1>
          {isBilingual && (
            <span className="mx-auto mt-2 inline-block rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
              عربي / English — Bilingual
            </span>
          )}
        </div>

        {!isAdminApproved && (
          <div className="no-print mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-amber-400/50 bg-amber-50/60 p-4 text-amber-900">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <AlertCircle className="h-5 w-5" />
              {isUserApproved
                ? "تم اعتمادك للمحتوى — بانتظار اعتماد الإدارة قبل تفعيل التصدير"
                : "المحتوى لم يُعتمد بعد — لا يمكن تصدير PDF قبل الاعتماد"}
            </div>
            {!isUserApproved && (
              <Button asChild size="sm" className="rounded-full font-bold">
                <Link to="/create">اذهب للاعتماد</Link>
              </Button>
            )}
          </div>
        )}

        <div className="no-print mt-8 overflow-hidden rounded-[2rem] border-4 border-secondary bg-card shadow-2xl">
          <div className="relative aspect-square w-full bg-secondary/30 md:aspect-[4/3]">
            {page?.imageUrl ? (
              <img
                src={page.imageUrl}
                alt={page.title ?? `صفحة ${page.n}`}
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-muted-foreground">
                الصورة قيد التجهيز…
              </div>
            )}
            <span className="absolute bottom-3 start-3 rounded-full bg-primary px-3.5 py-1 text-xs font-extrabold text-primary-foreground shadow-md">
              صفحة {page?.n}
            </span>
          </div>
          <div className="bg-card p-6">
            {hasEnglish && (
              <div className="mb-4 flex justify-center">
                <button
                  type="button"
                  onClick={toggleLang}
                  title={t("story.langHint")}
                  className="inline-flex items-center gap-1.5 rounded-full border-2 border-border px-3 py-1.5 text-xs font-extrabold transition-colors hover:bg-secondary"
                >
                  <Languages className="h-4 w-4" />
                  {t("story.showEnglish")}
                </button>
              </div>
            )}
            {isBilingual && lang === "ar" ? (
              <div className="grid gap-4 md:grid-cols-2">
                <div dir="rtl" className="text-center md:border-e-2 md:border-secondary md:pe-4">
                  {page?.title_ar && (
                    <h2 className="font-display text-xl font-extrabold text-primary">
                      {page.title_ar}
                    </h2>
                  )}
                  <p className="mt-2 font-display text-lg font-semibold leading-relaxed">
                    {page?.text_ar ?? page?.text}
                  </p>
                </div>
                <div dir="ltr" className="text-center">
                  {page?.title_en && (
                    <h2 className="font-display text-xl font-extrabold text-primary">
                      {page.title_en}
                    </h2>
                  )}
                  <p className="mt-2 font-display text-lg font-semibold leading-relaxed">
                    {page?.text_en}
                  </p>
                </div>
              </div>
            ) : (
              <div className="text-center" dir={showEnglish ? "ltr" : "rtl"}>
                {(showEnglish ? page?.title_en ?? page?.title : page?.title_ar ?? page?.title) && (
                  <h2 className="font-display text-2xl font-extrabold text-primary">
                    {showEnglish
                      ? page?.title_en ?? page?.title
                      : page?.title_ar ?? page?.title}
                  </h2>
                )}
                <p className="mt-2 font-display text-xl font-semibold leading-relaxed md:text-2xl">
                  {showEnglish
                    ? page?.text_en ?? page?.text
                    : page?.text_ar ?? page?.text}
                </p>
              </div>
            )}
            <div className="mt-5 flex items-center justify-center gap-4">
              <Button
                variant="outline"
                size="icon"
                className="rounded-full min-h-11 min-w-11"
                disabled={current === 0}
                onClick={() => setCurrent((c) => Math.max(0, c - 1))}
                aria-label="الصفحة السابقة"
              >
                <ChevronRight className="h-5 w-5" />
              </Button>
              <div className="flex flex-wrap justify-center gap-1.5">
                {pages.map((p, i) => (
                  <button
                    key={p.n}
                    type="button"
                    onClick={() => setCurrent(i)}
                    aria-label={`صفحة ${p.n}`}
                    aria-current={i === current ? "page" : undefined}
                    className="flex h-11 w-11 items-center justify-center rounded-full"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2.5 rounded-full motion-safe:transition-all ${
                        i === current ? "w-7 bg-primary" : "w-2.5 bg-border"
                      }`}
                    />
                  </button>
                ))}
              </div>
              <Button
                variant="outline"
                size="icon"
                className="rounded-full min-h-11 min-w-11"
                disabled={current === pages.length - 1}
                onClick={() => setCurrent((c) => Math.min(pages.length - 1, c + 1))}
                aria-label="الصفحة التالية"
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </div>

        <div className="no-print mt-6">
          <PdfActions
            title={story.title}
            childName={story.childName}
            moral={story.moral}
            language={story.language}
            contentType={story.contentType}
            aspectRatio={story.aspectRatio}
            templateId={story.templateId ?? undefined}
            gifterName={story.gifterName}
            gifterRelation={story.gifterRelation}
            disabled={!isAdminApproved}
            disabledReason={!isAdminApproved ? (isUserApproved ? "بانتظار اعتماد الإدارة" : "اعتمد المحتوى أولاً من معالج الإنشاء") : undefined}
            pages={pages.map((p) => ({
              n: p.n,
              title: p.title,
              text: p.text,
              title_ar: p.title_ar,
              text_ar: p.text_ar,
              title_en: p.title_en,
              text_en: p.text_en,
              imageUrl: p.imageUrl,
            }))}
          />
          <p className="mt-2 text-center text-xs text-muted-foreground">
            ملف PDF عالي الجودة بغلاف وجميع الصفحات — وتحفظ نسخة في حسابك
          </p>
        </div>

        {/* موافقة نشر القصة في «من أعمالنا» */}
        {isAdminApproved && (
          <div className="no-print mt-8 rounded-2xl border-2 border-pink-200 bg-pink-50/40 p-5">
            <div className="flex items-start gap-3">
              <Share2 className="mt-1 h-6 w-6 text-pink-600" />
              <div className="flex-1">
                <h3 className="font-display text-lg font-extrabold text-pink-900">
                  هل تسمح بنشر قصة {story.childName} ضمن «من أعمالنا»؟
                </h3>
                <p className="mt-1 text-sm text-pink-900/80">
                  بموافقتك، ستظهر هذه القصة كنموذج تنفيذ ضمن معرض أعمالنا في المكتبة (بعد مراجعة الإدارة).
                  هذا اختياري تماماً ويمكنك إلغاؤه في أي وقت.
                </p>
                {story.publishedToLibraryAt && (
                  <p className="mt-2 text-xs font-bold text-green-700">
                    ✅ منشورة في المعرض منذ {new Date(story.publishedToLibraryAt).toLocaleDateString("ar-EG")}
                  </p>
                )}
                <label className="mt-3 flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={story.publishConsent}
                    disabled={consentMutation.isPending || !!story.publishedToLibraryAt}
                    onChange={(e) => consentMutation.mutate(e.target.checked)}
                    className="h-5 w-5 accent-pink-600"
                  />
                  <span className="text-sm font-bold">
                    {story.publishConsent
                      ? "أوافق على النشر في معرض أعمالنا"
                      : "اضغط للموافقة على النشر"}
                  </span>
                </label>
              </div>
            </div>
          </div>
        )}

      </main>
      <Footer />
    </div>
  );
}
