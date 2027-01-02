import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Политика обработки персональных данных кандидатов — ладно.",
  description: "Черновик политики обработки персональных данных соискателей пекарни «ладно.» по 152-ФЗ.",
};

export default function JobsPrivacyPage() {
  return (
    <main className="min-h-screen bg-[#FAF7F2] px-4 py-10 text-[#231F1D]">
      <div className="mx-auto max-w-2xl rounded-2xl border border-[#E7DED2] bg-white p-6 shadow-sm sm:p-10">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[#EFE8DE] pb-4">
          <div className="text-2xl font-semibold tracking-tight">
            ладно<span className="text-[#C85A32]">.</span>
          </div>
          <span className="rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-medium text-[#92400E]">
            Черновик для юриста
          </span>
        </div>

        <h1 className="text-xl font-semibold sm:text-2xl">
          Согласие и политика обработки персональных данных соискателей (152-ФЗ)
        </h1>
        <p className="mt-2 text-sm text-[#6B625B]">
          Редакция-черновик для тестового стенда QA. Перед открытым запуском текст подлежит проверке и утверждению юристом.
        </p>

        <div className="mt-6 space-y-5 text-sm leading-relaxed text-[#38312C]">
          <section>
            <h2 className="font-semibold text-[#231F1D]">1. Оператор персональных данных</h2>
            <p className="mt-1">
              Пекарня «ладно.» (г. Санкт-Петербург, ул. Парашютная, д. 23, корп. 2). Полные реквизиты юридического лица / ИП указываются в утверждённой редакции.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-[#231F1D]">2. Какие данные мы запрашиваем</h2>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              <li>имя, указанное кандидатом;</li>
              <li>номер телефона и идентификатор/username в Telegram;</li>
              <li>сведения об опыте работы, предпочтительном графике и готовности к выходу;</li>
              <li>дополнительные сведения о себе и/или файл/фото резюме — только если кандидат решил приложить их добровольно.</li>
            </ul>
            <p className="mt-1 text-xs text-[#6B625B]">
              Мы не запрашиваем специальные категории персональных данных, сведения о возрасте, поле, гражданстве или внешности.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-[#231F1D]">3. Цель и способы обработки</h2>
            <p className="mt-1">
              Персональные данные обрабатываются исключительно для рассмотрения отклика на вакансии пекарни «ладно.», связи с кандидатом, приглашения на собеседование и стажировку. Обработка включает сбор, запись, систематизацию, хранение, уточнение, использование и удаление данных.
            </p>
          </section>

          <section>
            <h2 className="font-semibold text-[#231F1D]">4. Срок хранения и отзыв согласия</h2>
            <p className="mt-1">
              Данные хранятся до достижения цели подбора либо до отзыва согласия кандидатом (но не более 1 года с момента последнего отклика, если не заключён трудовой договор). Вы можете отозвать согласие и потребовать удалить анкету в любой момент, написав в бот <span className="font-medium">@ladno_jobs_bot</span> или обратившись в пекарню по адресу ул. Парашютная, 23к2.
            </p>
          </section>

          <section className="rounded-xl border border-[#F3E2D5] bg-[#FFF8F3] p-4 text-xs text-[#7C3A1D]">
            <strong>Примечание для юриста и запуска в прод:</strong> перед приёмом реальных анкет необходимо обеспечить локализацию баз данных с персональными данными граждан РФ на территории Российской Федерации (ч. 5 ст. 18 152-ФЗ) и вписать полные реквизиты оператора.
          </section>
        </div>
      </div>
    </main>
  );
}
