-- Ordem de exibição das instâncias (0 = prioridade / esquerda no inbox)
ALTER TABLE instances ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
