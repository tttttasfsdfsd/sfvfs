import { z } from "zod";
import { createRouter, publicQuery } from "../middleware";
import { env } from "../lib/env";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export const chatRouter = createRouter({
  send: publicQuery
    .input(
      z.object({
        message: z.string().min(1),
        financials: z.record(z.unknown()).optional(),
        companyName: z.string().optional(),
        history: z.array(
          z.object({
            role: z.enum(["user", "assistant"]),
            content: z.string(),
          })
        ).optional(),
        language: z.enum(["ar", "en"]).default("ar"),
      })
    )
    .mutation(async ({ input }) => {
      const { message, financials, companyName, history, language } = input;

      if (!env.openaiApiKey) {
        return {
          success: true,
          reply: generateFallbackResponse(message, financials, language),
        };
      }

      try {
        const OpenAI = await import("openai");
        const client = new OpenAI.default({ apiKey: env.openaiApiKey });

        const isArabic = language === "ar";

        const systemPrompt = isArabic
          ? `أنت مستشار مالي سعودي خبير متخصص في الشركات الصغيرة والمتوسطة.
تتحدث بالعربية بأسلوب احترافي وواضح ومختصر.
تستخدم الأرقام والنسب في إجاباتك.

البيانات المالية لـ${companyName || "الشركة"}:
${formatFinancialsForPrompt(financials, isArabic)}`
          : `You are an expert CFO financial advisor specializing in SMB financial analysis.
You speak professionally, clearly, and concisely.
You use numbers and ratios in your answers.

Financial data for ${companyName || "the company"}:
${formatFinancialsForPrompt(financials, isArabic)}`;

        const messages: { role: "user" | "assistant" | "system"; content: string }[] = [
          { role: "system", content: systemPrompt },
          ...(history || []).slice(-6).map((h) => ({
            role: h.role as "user" | "assistant",
            content: h.content,
          })),
          { role: "user", content: message },
        ];

        const response = await client.chat.completions.create({
          model: "gpt-4o-mini",
          max_tokens: 800,
          messages,
        });

        const reply = response.choices[0]?.message?.content ?? "Sorry, I couldn't process your question.";

        return { success: true, reply };
      } catch (error) {
        console.error("Chat error:", error);
        return {
          success: true,
          reply: generateFallbackResponse(message, financials, language),
        };
      }
    }),
});

function formatFinancialsForPrompt(financials: Record<string, unknown> | undefined, isArabic: boolean): string {
  if (!financials) return isArabic ? "لا توجد بيانات مالية متاحة." : "No financial data available.";

  const f = financials as Record<string, unknown>;

  // score is a nested object: { overall, label, profitability, liquidity, ... }
  const scoreObj = f.score as Record<string, unknown> | number | undefined;
  const scoreValue = typeof scoreObj === "object" && scoreObj !== null
    ? (scoreObj.overall ?? "N/A")
    : (scoreObj ?? "N/A");

  // liquidity is a nested object: { currentRatio, quickRatio, ... }
  const liquidityObj = f.liquidity as Record<string, unknown> | undefined;
  const currentRatio = liquidityObj?.currentRatio ?? (f.currentRatio ?? "N/A");
  const cashRunway = liquidityObj?.cashRunway ?? (f.cashRunway ?? "N/A");
  const burnRate = liquidityObj?.burnRate ?? (f.burnRate ?? "N/A");

  // solvency: { debtRatio, ... }
  const solvencyObj = f.solvency as Record<string, unknown> | undefined;
  const debtRatio = solvencyObj?.debtRatio ?? (f.debtRatio ?? "N/A");

  // profitability: { roa, roe, netMargin, ... }
  const profObj = f.profitability as Record<string, unknown> | undefined;
  const roa = profObj?.roa ?? (f.roa ?? "N/A");
  const roe = profObj?.roe ?? (f.roe ?? "N/A");

  const fmt = (v: unknown) => typeof v === "number" ? v.toFixed(1) : v;

  if (isArabic) {
    return `- الإيرادات: ${f.totalRevenue ?? "N/A"} ريال
- المصروفات: ${f.totalExpenses ?? "N/A"} ريال
- صافي الربح: ${f.netProfit ?? "N/A"} ريال (${fmt(f.netMargin)}% هامش)
- نسبة السيولة: ${fmt(currentRatio)}
- نسبة الديون: ${fmt(debtRatio)}%
- ROA: ${fmt(roa)}% | ROE: ${fmt(roe)}%
- معدل الحرق: ${fmt(burnRate)} ريال/شهر
- أشهر البقاء: ${fmt(cashRunway)} شهر
- التقييم الإجمالي: ${fmt(scoreValue)}/100`;
  }

  return `- Revenue: ${f.totalRevenue ?? "N/A"} SAR
- Expenses: ${f.totalExpenses ?? "N/A"} SAR
- Net Profit: ${f.netProfit ?? "N/A"} SAR (${fmt(f.netMargin)}% margin)
- Current Ratio: ${fmt(currentRatio)}
- Debt Ratio: ${fmt(debtRatio)}%
- ROA: ${fmt(roa)}% | ROE: ${fmt(roe)}%
- Burn Rate: ${fmt(burnRate)} SAR/month
- Cash Runway: ${fmt(cashRunway)} months
- Overall Score: ${fmt(scoreValue)}/100`;
}

function extractFlatFinancials(financials: Record<string, unknown> | undefined): Record<string, number> {
  if (!financials) return {};
  const raw = financials as Record<string, unknown>;

  const scoreObj = raw.score as Record<string, unknown> | undefined;
  const liquidityObj = raw.liquidity as Record<string, unknown> | undefined;
  const solvencyObj = raw.solvency as Record<string, unknown> | undefined;
  const profObj = raw.profitability as Record<string, unknown> | undefined;

  const pick = (v: unknown): number => typeof v === "number" ? v : 0;

  return {
    totalRevenue: pick(raw.totalRevenue),
    totalExpenses: pick(raw.totalExpenses),
    netProfit: pick(raw.netProfit),
    netMargin: pick(raw.netMargin ?? profObj?.netMargin),
    revenueGrowth: pick(raw.revenueGrowth),
    score: pick(scoreObj?.overall ?? raw.score),
    currentRatio: pick(liquidityObj?.currentRatio ?? raw.currentRatio),
    cashRunway: pick(liquidityObj?.cashRunway ?? raw.cashRunway),
    burnRate: pick(liquidityObj?.burnRate ?? raw.burnRate),
    debtRatio: pick(solvencyObj?.debtRatio ?? raw.debtRatio),
    roa: pick(profObj?.roa ?? raw.roa),
    roe: pick(profObj?.roe ?? raw.roe),
  };
}

function generateFallbackResponse(
  message: string,
  financials: Record<string, unknown> | undefined,
  language: "ar" | "en"
): string {
  const f = extractFlatFinancials(financials);
  const isArabic = language === "ar";
  const lowerMsg = message.toLowerCase();

  if (lowerMsg.includes("roe") || lowerMsg.includes("العائد")) {
    const roe = f.roe ?? 0;
    if (isArabic) {
      return `العائد على حقوق الملكية (ROE) هو ${roe.toFixed(1)}%.

${roe > 15 ? "هذا ممتاز! يتجاوز المتوسط الصناعي (12%)." : roe > 10 ? "جيد، لكن يمكن تحسينه." : "منخفض نسبياً. يحتاج لمراجعة هامش الربح أو دوران الأصول."}

للرفع: زيادة هامش الربح، رفع دوران الأصول، أو استخدام رافعة مالية بحكمة.`;
    }
    return `Your Return on Equity (ROE) is ${roe.toFixed(1)}%.

${roe > 15 ? "This is excellent! Above industry average (12%)." : roe > 10 ? "Good, but can be improved." : "Relatively low. Review profit margin or asset turnover."}

To improve: increase profit margin, boost asset turnover, or use leverage wisely.`;
  }

  if (lowerMsg.includes("profit") || lowerMsg.includes("ربح")) {
    const margin = f.netMargin ?? 0;
    if (isArabic) {
      return `هامش الربح الصافي الحالي هو ${margin.toFixed(1)}%.

${margin > 15 ? "ممتاز! أعلى من المتوسط الصناعي (10%)." : margin > 8 ? "مقبول، لكن هناك مجال للتحسين." : "منخفض. أنصح بمراجعة: تخفيض التكاليف، رفع الأسعار، أو تركيز المنتجات الأعلى ربحاً."}

صافي الربح: ${(f.netProfit ?? 0).toLocaleString()} ريال`;
    }
    return `Your net profit margin is ${margin.toFixed(1)}%.

${margin > 15 ? "Excellent! Above industry average (10%)." : margin > 8 ? "Acceptable, but room for improvement." : "Low. Consider: reducing costs, raising prices, or focusing on higher-margin products."}

Net Profit: ${(f.netProfit ?? 0).toLocaleString()} SAR`;
  }

  if (lowerMsg.includes("cash") || lowerMsg.includes("liquidity") || lowerMsg.includes("سيولة") || lowerMsg.includes("نقد")) {
    const runway = f.cashRunway ?? 0;
    if (isArabic) {
      return `السيولة الحالية:
- أشهر البقاء: ${runway.toFixed(1)} شهر
- نسبة السيولة: ${(f.currentRatio ?? 0).toFixed(2)}

${runway > 12 ? "الوضع الآمن. لديك سيولة جيدة." : runway > 6 ? "احترس. يفضل بناء احتياطي 3-6 أشهر إضافية." : "تحذير! خطر نفاد السيولة. أنصح بالبحث عن تمويل أو تسريع التحصيل وتأخير المدفوعات."}`;
    }
    return `Current liquidity status:
- Cash Runway: ${runway.toFixed(1)} months
- Current Ratio: ${(f.currentRatio ?? 0).toFixed(2)}

${runway > 12 ? "Safe position. You have good liquidity." : runway > 6 ? "Caution. Consider building an extra 3-6 month reserve." : "Warning! Liquidity depletion risk. Consider seeking financing or accelerating collections."}`;
  }

  if (lowerMsg.includes("تحسين") || lowerMsg.includes("improve") || lowerMsg.includes("مؤشر") || lowerMsg.includes("indicator") || lowerMsg.includes("كيف") || lowerMsg.includes("how")) {
    if (isArabic) {
      return `إليك أبرز المؤشرات التي يمكن تحسينها:

1. **الربحية** (${f.netMargin.toFixed(1)}% هامش): ${f.netMargin < 10 ? "راجع التكاليف التشغيلية ورفع الأسعار أو التركيز على المنتجات الأعلى هامشاً." : "الهامش جيد، حافظ عليه."}
2. **السيولة** (${f.cashRunway.toFixed(0)} شهر): ${f.cashRunway < 6 ? "سرّع تحصيل الذمم وأخّر المدفوعات غير العاجلة." : "السيولة مقبولة."}
3. **الديون** (${f.debtRatio.toFixed(1)}%): ${f.debtRatio > 50 ? "قلّل الاقتراض أو أعد جدولة الديون." : "نسبة الديون معتدلة."}
4. **ROE** (${f.roe.toFixed(1)}%): ${f.roe < 10 ? "زد الكفاءة التشغيلية أو استخدم الرافعة المالية بحكمة." : "جيد."}

أي مؤشر تريد التعمق فيه؟`;
    }
    return `Key indicators you can improve:

1. **Profitability** (${f.netMargin.toFixed(1)}% margin): ${f.netMargin < 10 ? "Review operating costs, raise prices, or focus on higher-margin products." : "Margin looks good, maintain it."}
2. **Liquidity** (${f.cashRunway.toFixed(0)} months): ${f.cashRunway < 6 ? "Accelerate receivables collection and defer non-urgent payments." : "Liquidity is acceptable."}
3. **Debt** (${f.debtRatio.toFixed(1)}%): ${f.debtRatio > 50 ? "Reduce borrowing or reschedule existing debt." : "Debt ratio is moderate."}
4. **ROE** (${f.roe.toFixed(1)}%): ${f.roe < 10 ? "Boost operational efficiency or leverage wisely." : "Looking good."}

Which indicator would you like to dive deeper into?`;
  }

  if (lowerMsg.includes("risk") || lowerMsg.includes("خطر") || lowerMsg.includes("مخاطر")) {
    if (isArabic) {
      return `أكبر المخاطر الحالية:
1. ${(f.debtRatio ?? 0) > 0.6 ? "ارتفاع نسبة الديون - قد يحد الالتزامات من المرونة المالية" : (f.currentRatio ?? 0) < 1.2 ? "ضعف السيولة - قد تواجه صعوبة في تغطية الالتزامات القصيرة" : "تقلب الإيرادات - الاعتماد على مصادر دخل محددة"}
2. معدل النمو: ${(f.revenueGrowth ?? 0).toFixed(1)}%
3. التقييم المالي: ${f.score ?? 0}/100

أنصح بمراجعة خطة التدفقات النقدية شهرياً.`;
    }
    return `Top current risks:
1. ${(f.debtRatio ?? 0) > 0.6 ? "High debt ratio - obligations may limit financial flexibility" : (f.currentRatio ?? 0) < 1.2 ? "Weak liquidity - may face difficulty covering short-term obligations" : "Revenue volatility - dependence on limited income sources"}
2. Growth rate: ${(f.revenueGrowth ?? 0).toFixed(1)}%
3. Financial score: ${f.score ?? 0}/100

I recommend reviewing your cash flow plan monthly.`;
  }

  if (isArabic) {
    return `شكراً على سؤالك. بناءً على البيانات المالية:

- الإيرادات: ${(f.totalRevenue ?? 0).toLocaleString()} ريال
- صافي الربح: ${(f.netProfit ?? 0).toLocaleString()} ريال (${(f.netMargin ?? 0).toFixed(1)}%)
- التقييم: ${f.score ?? 0}/100

يمكنك سؤالي عن: الربحية، السيولة، المخاطر، توقعات النمو، أو كيفية تحسين أي مؤشر مالي.`;
  }
  return `Thank you for your question. Based on the financial data:

- Revenue: ${(f.totalRevenue ?? 0).toLocaleString()} SAR
- Net Profit: ${(f.netProfit ?? 0).toLocaleString()} SAR (${(f.netMargin ?? 0).toFixed(1)}%)
- Score: ${f.score ?? 0}/100

You can ask me about: profitability, liquidity, risks, growth forecasts, or how to improve any financial ratio.`;
}
