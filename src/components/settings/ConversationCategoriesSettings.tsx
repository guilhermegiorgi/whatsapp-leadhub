import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Layers, Loader2, Plus, Save } from "lucide-react";
import { HeadingSub, TextMono, TextSmall } from "@/components/Typography";
import { Button } from "@/components/ui/button";
import {
  getConversationCategorySettings,
  saveConversationCategorySettings,
} from "@/lib/server-functions";
import {
  formatConversationCategoryLabel,
  isProtectedConversationCategory,
  normalizeConversationCategory,
} from "@/lib/defaults/conversation-categories";
import { toast } from "sonner";

type ConversationCategorySettings = {
  categories: string[];
  visibleCategories: string[];
};

export function ConversationCategoriesSettings() {
  const qc = useQueryClient();
  const getSettingsFn = useServerFn(getConversationCategorySettings);
  const saveSettingsFn = useServerFn(saveConversationCategorySettings);

  const settingsQ = useQuery({
    queryKey: ["settings", "conversation-categories"],
    queryFn: () => getSettingsFn(),
    staleTime: 30000,
  });

  const [categories, setCategories] = useState<string[]>([]);
  const [visibleCategories, setVisibleCategories] = useState<string[]>([]);
  const [newCategory, setNewCategory] = useState("");

  useEffect(() => {
    const data = settingsQ.data as ConversationCategorySettings | undefined;
    if (!data) return;
    setCategories(data.categories || []);
    setVisibleCategories(data.visibleCategories || []);
  }, [settingsQ.data]);

  const saveMut = useMutation({
    mutationFn: async () =>
      saveSettingsFn({
        data: {
          categories,
          visibleCategories,
        },
      }),
    onSuccess: (res: { ok?: boolean; error?: string }) => {
      if (res?.ok === false) {
        toast.error(res?.error || "Falha ao salvar categorias");
        return;
      }
      toast.success("Categorias salvas — o Inbox atualiza automaticamente");
      qc.invalidateQueries({ queryKey: ["settings", "conversation-categories"] });
      qc.invalidateQueries({ queryKey: ["inbox", "conversation-categories"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const addCategory = () => {
    const normalized = normalizeConversationCategory(newCategory);
    if (!normalized) {
      toast.error("Informe um nome válido (letras, números ou _)");
      return;
    }
    if (categories.includes(normalized)) {
      setNewCategory("");
      return;
    }
    setCategories((prev) => [...prev, normalized]);
    setVisibleCategories((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
    setNewCategory("");
  };

  const toggleVisible = (cat: string, checked: boolean) => {
    setVisibleCategories((prev) => {
      if (checked) return prev.includes(cat) ? prev : [...prev, cat];
      return prev.filter((c) => c !== cat);
    });
  };

  const removeCategory = (cat: string) => {
    if (isProtectedConversationCategory(cat)) return;
    setCategories((prev) => prev.filter((c) => c !== cat));
    setVisibleCategories((prev) => prev.filter((c) => c !== cat));
  };

  return (
    <section className="space-y-6">
      <div className="rounded-2xl border border-frost-border bg-white/[0.02] p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="size-10 rounded-xl border border-frost-border grid place-items-center shrink-0">
            <Layers className="size-5 text-primary" />
          </div>
          <div>
            <HeadingSub className="text-[18px] mb-1">Categorias de conversa</HeadingSub>
            <TextSmall className="text-muted-foreground max-w-[52ch]">
              Defina as classificações usadas no Inbox (LEAD, AMIGO, FAMÍLIA, etc.). Marque quais
              aparecem no filtro e nos badges da lista. Contatos já classificados mantêm a categoria
              salva no perfil.
            </TextSmall>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCategory();
              }
            }}
            placeholder="Nova categoria (ex.: parceiro, fornecedor)"
            className="bg-muted border border-frost-border rounded-lg px-3 py-2 text-sm font-mono outline-none text-foreground flex-1 focus:border-primary/40"
          />
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={addCategory}
            className="shrink-0"
          >
            <Plus className="size-3 mr-1" />
            Adicionar
          </Button>
        </div>

        <TextSmall className="text-[10px] text-muted-foreground">
          O identificador é salvo em minúsculas sem acento (ex.: &quot;Parceiro VIP&quot; →
          parceiro_vip). O rótulo no Inbox é gerado automaticamente.
        </TextSmall>

        {settingsQ.isLoading ? (
          <div className="py-8 flex justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="rounded-xl border border-frost-border/40 divide-y divide-frost-border/30 max-h-[420px] overflow-y-auto">
            {categories.map((cat) => {
              const visible = visibleCategories.includes(cat);
              const protectedCat = isProtectedConversationCategory(cat);
              return (
                <div key={cat} className="p-3 flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-[12px] cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={(e) => toggleVisible(cat, e.target.checked)}
                      className="shrink-0"
                    />
                    <span className="font-semibold shrink-0">
                      {formatConversationCategoryLabel(cat)}
                    </span>
                    <TextMono className="text-[10px] opacity-50 truncate">{cat}</TextMono>
                  </label>
                  {protectedCat ? (
                    <TextSmall className="text-[10px] text-muted-foreground shrink-0">
                      sistema
                    </TextSmall>
                  ) : (
                    <button
                      type="button"
                      onClick={() => removeCategory(cat)}
                      className="text-[10px] px-2 py-1 rounded border border-red-500/30 text-red-400 hover:bg-red-500/10 shrink-0"
                    >
                      Remover
                    </button>
                  )}
                </div>
              );
            })}
            {categories.length === 0 && (
              <div className="p-6 text-center text-muted-foreground text-sm">
                Nenhuma categoria cadastrada.
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <TextSmall className="text-[11px] text-muted-foreground">
            {visibleCategories.length} de {categories.length} visíveis no filtro do Inbox
          </TextSmall>
          <Button
            variant="default"
            size="sm"
            type="button"
            onClick={() => saveMut.mutate()}
            disabled={
              saveMut.isPending || categories.length === 0 || visibleCategories.length === 0
            }
          >
            {saveMut.isPending ? (
              <Loader2 className="size-3 mr-2 animate-spin" />
            ) : (
              <Save className="size-3 mr-2" />
            )}
            Salvar categorias
          </Button>
        </div>
      </div>
    </section>
  );
}
