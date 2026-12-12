import { SlidersHorizontal } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { FilterChip } from "@/components/filter-chip";
import {
  LANGUAGES,
  DISCOVERY_MODES,
  changeCatalogSearch,
  WORLDS,
  type CategoryId,
  type LanguageId,
} from "@/lib/catalog";
import {
  WORLD_TAGS,
  isDiscoveryWorld,
  type DiscoveryTag,
  type DiscoveryMode,
} from "@/lib/discovery/types";
import type { ReactNode } from "react";

type CatalogTo = "/list" | "/fate";

export function CatalogFilters({
  to,
  searchField,
  cat,
  lang,
  tag,
  view,
}: {
  to: CatalogTo;
  searchField?: ReactNode;
  cat: CategoryId;
  lang?: LanguageId;
  tag?: DiscoveryTag;
  view?: DiscoveryMode;
}) {
  const search = { cat, lang, tag, view };
  const tags = isDiscoveryWorld(cat) ? WORLD_TAGS[cat] : [];
  const mode = DISCOVERY_MODES.find((item) => item.id === view && view !== "all");
  const selectedOptions = [lang, mode?.label].filter(Boolean).join(" · ");
  return (
    <div className="catalog-controls">
      <div className="night-toolbar">
        <nav aria-label="Направление" className="night-tabs">
          {WORLDS.map((item) => (
            <Link
              key={item.id}
              to={to}
              className="night-tab"
              data-selected={cat === item.id}
              activeOptions={{ exact: true }}
              search={changeCatalogSearch(search, { cat: item.id })}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        {searchField}
      </div>
      <div className="topic-filters">
        {tags.length ? (
          <FilterRow label="Тема">
            <FilterChip active={!tag} asChild>
              <Link to={to} search={changeCatalogSearch(search, { tag: undefined })}>
                Все темы
              </Link>
            </FilterChip>
            {tags.map((item) => (
              <FilterChip key={item.id} active={tag === item.id} asChild>
                <Link to={to} search={changeCatalogSearch(search, { tag: item.id })}>
                  {item.label}
                </Link>
              </FilterChip>
            ))}
          </FilterRow>
        ) : null}
        <details>
          <summary className="night-link cursor-pointer py-2">
            <SlidersHorizontal size={17} /> Фильтры{selectedOptions ? ` · ${selectedOptions}` : ""}
          </summary>
          <div className="filter-options">
            <FilterRow label="Язык">
              <FilterChip active={!lang} asChild>
                <Link to={to} search={changeCatalogSearch(search, { lang: undefined })}>
                  Все
                </Link>
              </FilterChip>
              {LANGUAGES.map((item) => (
                <FilterChip key={item.id} active={lang === item.id} asChild>
                  <Link to={to} search={changeCatalogSearch(search, { lang: item.id })}>
                    {item.label}
                  </Link>
                </FilterChip>
              ))}
            </FilterRow>
            {tags.length ? (
              <FilterRow label="Ежедневные находки">
                {DISCOVERY_MODES.map((item) => (
                  <FilterChip key={item.id} active={(view ?? "all") === item.id} asChild>
                    <Link to={to} search={changeCatalogSearch(search, { view: item.id })}>
                      {item.label}
                    </Link>
                  </FilterChip>
                ))}
              </FilterRow>
            ) : null}
          </div>
        </details>
      </div>
    </div>
  );
}

function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="filter-row" role="group" aria-label={label}>
      {label !== "Тема" && <p className="text-sm mb-2 text-muted">{label}</p>}
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}
