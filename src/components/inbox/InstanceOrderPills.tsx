import { useEffect, useState } from "react";
import { DragDropContext, Draggable, Droppable, type DropResult } from "@hello-pangea/dnd";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  names: string[];
  activeName: string;
  aliasMap: Record<string, string>;
  onSelect: (name: string) => void;
  onReorder: (order: string[]) => void;
};

export function InstanceOrderPills({ names, activeName, aliasMap, onSelect, onReorder }: Props) {
  const [localNames, setLocalNames] = useState(names);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (isDragging) return;
    setLocalNames(names);
  }, [names, isDragging]);

  if (localNames.length <= 1) return null;

  const onDragEnd = (result: DropResult) => {
    setIsDragging(false);
    const { destination, source } = result;
    if (!destination || destination.index === source.index) return;
    const next = [...localNames];
    const [moved] = next.splice(source.index, 1);
    next.splice(destination.index, 0, moved);
    setLocalNames(next);
    onReorder(next);
  };

  return (
    <div className="space-y-1.5">
      <p className="text-[9px] text-muted-foreground/60 px-0.5">
        Arraste para prioridade · esquerda = principal
      </p>
      <DragDropContext onDragStart={() => setIsDragging(true)} onDragEnd={onDragEnd}>
        <Droppable droppableId="inbox-instance-order" direction="horizontal">
          {(provided) => (
            <div
              ref={provided.innerRef}
              {...provided.droppableProps}
              className="flex gap-1.5 flex-wrap"
            >
              {localNames.map((instName, instIdx) => {
                const isActive = instName === activeName;
                const alias = aliasMap[instName] ?? instName;
                const isPrimary = instIdx === 0;
                return (
                  <Draggable key={instName} draggableId={instName} index={instIdx}>
                    {(dragProvided, snapshot) => (
                      <div
                        ref={dragProvided.innerRef}
                        {...dragProvided.draggableProps}
                        className={cn(
                          "flex items-center rounded-lg overflow-hidden transition-shadow",
                          snapshot.isDragging && "shadow-lg ring-1 ring-primary/40 z-10",
                        )}
                      >
                        <button
                          type="button"
                          {...dragProvided.dragHandleProps}
                          className={cn(
                            "px-1 py-1 border border-r-0 rounded-l-lg transition-colors",
                            isActive
                              ? "bg-primary/20 border-primary/30 text-primary"
                              : "bg-muted/40 border-border/10 text-muted-foreground hover:text-foreground",
                          )}
                          title="Arrastar para reordenar"
                          aria-label={`Reordenar ${alias}`}
                        >
                          <GripVertical className="size-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelect(instName)}
                          className={cn(
                            "px-2.5 py-1 rounded-r-lg text-[10px] font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1",
                            isActive
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted/50 text-muted-foreground hover:text-foreground hover:bg-white/5 border border-border/10 border-l-0",
                          )}
                        >
                          {isPrimary && (
                            <span
                              className={cn(
                                "text-[8px] px-1 rounded font-black tracking-widest",
                                isActive
                                  ? "bg-primary-foreground/20"
                                  : "bg-primary/15 text-primary",
                              )}
                            >
                              1º
                            </span>
                          )}
                          {alias}
                        </button>
                      </div>
                    )}
                  </Draggable>
                );
              })}
              {provided.placeholder}
            </div>
          )}
        </Droppable>
      </DragDropContext>
    </div>
  );
}
