
'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { CalendarIcon, MessageSquarePlus, Pencil, UploadCloud, File as FileIcon, Trash2, AlertCircle, FileText, Image as ImageIcon, Download, Loader, Play, StopCircle, MapPin, X, ChevronsUpDown, Check, Archive, CheckCircle2, ArrowLeft, Navigation, ExternalLink } from 'lucide-react';
import { format, formatDistanceToNow, setHours, setMinutes, differenceInMinutes } from 'date-fns';
import { it } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import { Intervention, Client, User, InterventionPriority, InterventionStatus, InterventionType, Attachment, AppConfiguration, WorkLog, GeolocationPosition } from '@/lib/types';
import { useToast } from '@/hooks/use-toast';
import { updateIntervention, getUserById, getAppConfiguration, updateUser, markRelatedNotificationsAsRead } from '@/lib/data';
import { ScrollArea } from '../ui/scroll-area';
import { Separator } from '../ui/separator';
import { useUser } from '@/contexts/user-context';
import { EditUserForm } from './edit-user-form';
import { v4 as uuidv4 } from 'uuid';
import { Alert, AlertDescription, AlertTitle } from '../ui/alert';
import Image from 'next/image';
import { Checkbox } from '../ui/checkbox';
import { compressAttachment } from '@/lib/image-compression';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '../ui/command';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

const formSchema = z.object({
  title: z.string().min(5, { message: 'Il titolo deve contenere almeno 5 caratteri.' }),
  clientId: z.string({ required_error: 'Il cliente è obbligatorio.' }),
  type: z.enum(['standard', 'new_installation']),
  description: z.string().min(10, { message: 'La descrizione deve contenere almeno 10 caratteri.' }),
  priority: z.enum(['Bassa', 'Media', 'Alta', 'Critica'], { required_error: 'La priorità è obbligatoria.' }),
  status: z.enum(['Nuovo', 'In corso', 'Archiviato', 'Completato', 'Annullato', 'Da Fatturare', 'Fatturato'], { required_error: 'Lo stato è obbligatorio.' }),
  dueDate: z.date().optional().nullable(),
  dueTime: z.string().optional().nullable(),
  assignedOperatorIds: z.array(z.string()).default([]),
  newUpdate: z.string().optional(),
  timeSpent: z.coerce.number().min(0, { message: 'Le ore impiegate non possono essere negative.' }).optional(),
  materialsUsed: z.string().optional(),
  attachments: z.array(z.any()).optional(),
  workLogs: z.array(z.any()).optional(),
  notifyClient: z.boolean().default(false),
  cost: z.coerce.number().min(0).optional().nullable(),
}).superRefine((data, ctx) => {
    if (data.status === 'Completato') {
        if (data.timeSpent === undefined || data.timeSpent === null) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['timeSpent'],
                message: 'Le ore impiegate sono obbligatorie per completare l\'intervento.',
            });
        }
        if (!data.materialsUsed || data.materialsUsed.trim() === '') {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['materialsUsed'],
                message: 'I materiali impiegati sono obbligatori per completare l\'intervento.',
            });
        }
    }
});


interface EditInterventionFormProps {
  intervention: Intervention | null;
  onInterventionUpdated: () => void;
  onClientUpdated: (user: User) => void;
  clients: Client[];
  operators: User[];
  currentUser: User;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
}

export function EditInterventionForm({ intervention, onInterventionUpdated, onClientUpdated, clients, operators, currentUser, isOpen, setIsOpen }: EditInterventionFormProps) {
  const { toast } = useToast();
  const [isClientEditOpen, setIsClientEditOpen] = useState(false);
  const [selectedClient, setSelectedClient] = useState<User | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isProcessingGeo, setIsProcessingGeo] = useState(false);
  const [attachmentToView, setAttachmentToView] = useState<Attachment | null>(null);
  const [isFetchingAttachment, setIsFetchingAttachment] = useState(false);
  const [attachmentDataUri, setAttachmentDataUri] = useState<string | null>(null);
  const [appConfig, setAppConfig] = useState<AppConfiguration | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isCompleteConfirmOpen, setIsCompleteConfirmOpen] = useState(false);


  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      type: 'standard',
      dueTime: '',
      attachments: [],
      workLogs: [],
      notifyClient: false,
      cost: null,
    }
  });

  useEffect(() => {
    if (isOpen && intervention?.id && currentUser?.id) {
      markRelatedNotificationsAsRead(currentUser.id, intervention.id)
        .then(() => {
          window.dispatchEvent(new CustomEvent('mannatic:notifications-updated'));
        })
        .catch((err) => console.error('Error marking intervention notifications as read:', err));
    }
  }, [isOpen, intervention?.id, currentUser?.id]);

  useEffect(() => {
    async function loadConfig() {
        const config = await getAppConfiguration();
        setAppConfig(config);
    }
    loadConfig();

    if (intervention) {
      const dueDate = intervention.dueDate ? new Date(intervention.dueDate) : null;
      form.reset({
        ...intervention,
        type: intervention.type || 'standard',
        dueDate: dueDate,
        dueTime: intervention.dueDate ? format(new Date(intervention.dueDate), 'HH:mm') : '',
        priority: intervention.priority,
        status: intervention.status,
        assignedOperatorIds: intervention.assignedOperatorIds || [],
        newUpdate: '',
        timeSpent: intervention.timeSpent ?? undefined,
        materialsUsed: intervention.materialsUsed ?? '',
        attachments: intervention.attachments || [],
        workLogs: intervention.workLogs || [],
        notifyClient: false,
        cost: intervention.cost ?? null,
      });
    }
  }, [intervention, form]);
  
  const attachments = form.watch('attachments');
  const workLogs = form.watch('workLogs') as WorkLog[] | undefined;
  const activeWorkLog = workLogs?.find(log => log.operatorId === currentUser.id && !log.endTime);
  const newUpdateValue = form.watch('newUpdate');
  const statusValue = form.watch('status');
  const showNotifyClient = (newUpdateValue && newUpdateValue.trim() !== '') || (intervention && statusValue !== intervention.status);


  const [isLocalizingClient, setIsLocalizingClient] = useState(false);
  const watchedClientId = form.watch('clientId');
  const currentClient = React.useMemo(() => {
    const fromProps = clients.find(c => c.id === watchedClientId);
    if (fromProps) return fromProps;
    if (selectedClient && selectedClient.id === watchedClientId) return selectedClient;
    return null;
  }, [clients, watchedClientId, selectedClient]);

  const handleLocalizeClient = async () => {
    const targetClientId = form.getValues('clientId');
    if (!targetClientId) {
      toast({ variant: 'destructive', title: 'Nessun cliente', description: 'Seleziona prima un cliente da localizzare.' });
      return;
    }
    if (typeof window === 'undefined' || !navigator.geolocation) {
      toast({ variant: 'destructive', title: 'Geolocalizzazione non supportata', description: 'Il tuo browser non supporta la geolocalizzazione GPS.' });
      return;
    }

    setIsLocalizingClient(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = Number(position.coords.latitude.toFixed(6));
        const lng = Number(position.coords.longitude.toFixed(6));
        try {
          const updated = await updateUser(targetClientId, {
            latitude: lat,
            longitude: lng,
          });
          if (updated) {
            setSelectedClient(updated);
            onClientUpdated(updated);
            toast({
              title: 'Posizione GPS Aggiornata',
              description: `Coordinate salvate per ${updated.name}: ${lat}, ${lng}`,
            });
          }
        } catch (err: any) {
          console.error('Error saving GPS coordinates:', err);
          toast({
            variant: 'destructive',
            title: 'Errore Salvataggio',
            description: 'Impossibile salvare le coordinate GPS del cliente.',
          });
        } finally {
          setIsLocalizingClient(false);
        }
      },
      (error) => {
        setIsLocalizingClient(false);
        let desc = 'Impossibile ottenere la posizione GPS.';
        if (error.code === 1) desc = 'Permesso di accesso alla posizione negato.';
        else if (error.code === 2) desc = 'Segnale GPS non disponibile.';
        else if (error.code === 3) desc = 'Richiesta di posizione scaduta.';
        toast({
          variant: 'destructive',
          title: 'Errore Rilevamento GPS',
          description: desc,
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleOpenClientEdit = async () => {
    const clientId = form.getValues('clientId');
    if (!clientId) return;
    const clientUser = await getUserById(clientId);
    if (clientUser) {
        setSelectedClient(clientUser);
        setIsClientEditOpen(true);
    } else {
        toast({variant: 'destructive', title: 'Errore', description: 'Impossibile trovare i dati del cliente.'});
    }
  };
  
  if (!intervention) return null;


  async function onSubmit(values: z.infer<typeof formSchema>) {
    if (currentUser.role === 'Client') {
      setIsOpen(false);
      return;
    }
    
    let newUpdates = intervention?.updates || [];
    if(values.newUpdate && values.newUpdate.trim() !== '') {
        newUpdates = [{ 
            date: new Date().toISOString(), 
            description: values.newUpdate.trim(),
            userName: currentUser.name
        }, ...newUpdates];
    }
    
    let finalDueDate: string | null | undefined = values.dueDate ? values.dueDate.toISOString() : null;

    if (values.dueDate) {
        let date = new Date(values.dueDate);
        if (values.dueTime) {
            try {
                const [hours, minutes] = values.dueTime.split(':').map(Number);
                date = setHours(date, hours);
                date = setMinutes(date, minutes);
            } catch(e) {
                console.error("Invalid time value", e);
            }
        }
        finalDueDate = date.toISOString();
    }


    const updatedInterventionData = {
        ...intervention,
        ...values,
        type: values.type as InterventionType,
        priority: values.priority as InterventionPriority,
        status: values.status as InterventionStatus,
        dueDate: finalDueDate,
        updates: newUpdates,
        timeSpent: values.timeSpent === undefined ? null : values.timeSpent,
        materialsUsed: values.materialsUsed || null,
        completedAt: values.status === 'Completato' && !intervention?.completedAt ? new Date().toISOString() : intervention?.completedAt || null,
        attachments: values.attachments,
        workLogs: values.workLogs,
        cost: isAdmin ? values.cost : intervention?.cost,
    };
    
    const updated = await updateIntervention(intervention!.id, updatedInterventionData);
    
    if (updated) {
        onInterventionUpdated();
        toast({
          title: 'Intervento aggiornato',
          description: `L'intervento "${values.title}" è stato aggiornato con successo.`,
        });
        setIsOpen(false);
    } else {
        toast({
            variant: 'destructive',
            title: 'Errore',
            description: "Impossibile aggiornare l'intervento.",
        });
    }
  }

  const handleQuickArchive = async () => {
    if (!intervention) return;
    setIsArchiving(true);
    try {
        const updated = await updateIntervention(intervention.id, { status: 'Archiviato' });
        if (updated) {
            onInterventionUpdated();
            toast({ title: 'Intervento archiviato', description: `L'intervento #${intervention.id} è stato archiviato.` });
            setIsOpen(false);
        }
    } catch (e) {
        toast({ variant: 'destructive', title: 'Errore', description: 'Impossibile archiviare l\'intervento.' });
    } finally {
        setIsArchiving(false);
    }
  }

  const handleQuickComplete = () => {
    const hours = form.getValues('timeSpent');
    const materials = form.getValues('materialsUsed');

    if (hours === undefined || hours === null || !materials || materials.trim() === '') {
        setIsCompleteConfirmOpen(true);
    } else {
        form.setValue('status', 'Completato');
        form.handleSubmit(onSubmit)();
    }
  };

  const onConfirmCompleteWithoutDetails = () => {
    if (form.getValues('timeSpent') === undefined || form.getValues('timeSpent') === null) {
        form.setValue('timeSpent', 0);
    }
    if (!form.getValues('materialsUsed') || form.getValues('materialsUsed')?.trim() === '') {
        form.setValue('materialsUsed', 'N/D');
    }
    form.setValue('status', 'Completato');
    form.handleSubmit(onSubmit)();
    setIsCompleteConfirmOpen(false);
  }
  
  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    let newAttachments: Attachment[] = [];
    let hadError = false;

    for (const file of Array.from(files)) {
        if (file.size > MAX_FILE_SIZE) {
            toast({
                variant: 'destructive',
                title: 'File troppo grande',
                description: `Il file "${file.name}" supera il limite di 5MB.`,
            });
            hadError = true;
            continue;
        }

        try {
            const dataUri = await compressAttachment(file);
            try {
              const { uploadFileToSupabase } = await import('@/lib/supabase-storage');
              const uploadRes = await uploadFileToSupabase(dataUri, file.name, 'interventions');
              newAttachments.push({
                  id: uuidv4(),
                  name: file.name,
                  url: uploadRes.url || dataUri,
                  type: file.type,
                  uploadedAt: new Date().toISOString(),
                  uploadedBy: currentUser.name,
              });
            } catch(e) {
              newAttachments.push({
                  id: uuidv4(),
                  name: file.name,
                  url: dataUri,
                  type: file.type,
                  uploadedAt: new Date().toISOString(),
                  uploadedBy: currentUser.name,
              });
            }
        } catch (error) {
            console.error("File read/compression failed", error);
            toast({
                variant: 'destructive',
                title: 'Lettura file fallita',
                description: `Impossibile leggere o comprimere il file "${file.name}".`,
            });
            hadError = true;
        }
    }

    if (newAttachments.length > 0) {
        form.setValue('attachments', [
            ...(form.getValues('attachments') || []),
            ...newAttachments,
        ]);
    }
    setIsUploading(false);
    if (!hadError) {
        toast({
            title: 'File aggiunti',
            description: 'Ricorda di salvare per rendere permanenti le modifiche.',
        });
    }
  };

  const handleRemoveAttachment = async (attachmentToRemove: Attachment) => {
    form.setValue('attachments', (form.getValues('attachments') || []).filter(att => att.id !== attachmentToRemove.id));
    toast({
        title: 'Allegato rimosso',
        description: `Il file "${attachmentToRemove.name}" è stato rimosso dalla lista. Salva per confermare.`,
    });
  }

  const handleViewAttachment = async (attachment: Attachment) => {
    setAttachmentToView(attachment);
    setIsFetchingAttachment(true);
    setAttachmentDataUri(null);

    try {
      if (attachment.url && (attachment.url.startsWith('http://') || attachment.url.startsWith('https://') || attachment.url.startsWith('data:'))) {
        setAttachmentDataUri(attachment.url);
      } else if (attachment.url) {
        const { getSignedFileUrl } = await import('@/lib/supabase-storage');
        const signedUrl = await getSignedFileUrl(attachment.url);
        setAttachmentDataUri(signedUrl);
      } else {
        const filePath = `${intervention.id}/${attachment.id}-${attachment.name}`;
        const { getSignedFileUrl } = await import('@/lib/supabase-storage');
        const signedUrl = await getSignedFileUrl(filePath);
        setAttachmentDataUri(signedUrl);
      }
    } catch (e) {
      console.error('Error opening attachment:', e);
      toast({ variant: 'destructive', title: 'Errore Download', description: 'Impossibile scaricare l\'allegato.' });
    } finally {
      setIsFetchingAttachment(false);
    }
  };
  
  const handleWorkLogToggle = () => {
    setIsProcessingGeo(true);
    if (!navigator.geolocation) {
        toast({ variant: 'destructive', title: 'Geolocalizzazione non supportata', description: 'Il tuo browser non supporta la geolocalizzazione.' });
        setIsProcessingGeo(false);
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (position) => {
            const coords: GeolocationPosition = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
            };
            const now = new Date().toISOString();
            
            const currentLogs = form.getValues('workLogs') || [];

            if (activeWorkLog) {
                // Clocking out
                const updatedLogs = currentLogs.map(log => 
                    log.id === activeWorkLog.id 
                        ? { ...log, endTime: now, endPosition: coords } 
                        : log
                );
                form.setValue('workLogs', updatedLogs);

                // Recalculate total time spent
                const totalMinutes = updatedLogs
                    .filter(log => log.endTime)
                    .reduce((acc, log) => acc + differenceInMinutes(new Date(log.endTime!), new Date(log.startTime)), 0);
                form.setValue('timeSpent', parseFloat((totalMinutes / 60).toFixed(2)));

                toast({ title: 'Uscita registrata', description: 'Hai terminato il lavoro per questo intervento.' });
            } else {
                // Clocking in
                const newLog: WorkLog = {
                    id: uuidv4(),
                    operatorId: currentUser.id,
                    operatorName: currentUser.name,
                    startTime: now,
                    startPosition: coords,
                };
                form.setValue('workLogs', [...currentLogs, newLog]);
                
                // Auto-assign if not already assigned
                if (!form.getValues('assignedOperatorIds')?.includes(currentUser.id)) {
                    form.setValue('assignedOperatorIds', [...(form.getValues('assignedOperatorIds') || []), currentUser.id]);
                }
                
                toast({ title: 'Entrata registrata', description: 'Hai iniziato il lavoro per questo intervento.' });
            }
            setIsProcessingGeo(false);
        },
        () => {
            toast({ variant: 'destructive', title: 'Errore Geolocalizzazione', description: 'Impossibile ottenere la tua posizione. Assicurati di aver dato i permessi.' });
            setIsProcessingGeo(false);
        }
    );
  };
  
  const canSetInvoiceStatus = currentUser.role === 'Admin' || currentUser.role === 'Creator';
  const isOperator = currentUser.role === 'Operator';
  const isAdmin = currentUser.role === 'Admin' || currentUser.role === 'Creator';
  const isClient = currentUser.role === 'Client';
  
  const AttachmentPreview = ({ att }: { att: Attachment }) => {
    if (att.type.startsWith('image/')) {
        return <ImageIcon className="h-5 w-5" />;
    }
    if (att.type === 'application/pdf') {
        return <FileText className="h-5 w-5" />;
    }
    return <FileIcon className="h-5 w-5" />;
  };


  return (
    <>
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="sm:max-w-2xl flex flex-col p-0 max-h-[calc(100dvh-1.5rem)] md:max-h-[90vh] h-[calc(100dvh-1.5rem)] md:h-auto w-[calc(100%-1rem)] sm:w-full rounded-2xl md:rounded-lg overflow-hidden">
        <DialogHeader className="p-4 sm:p-6 pb-2 sm:pb-0 shrink-0 flex flex-row items-center gap-3 pr-14 border-b sm:border-b-0">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="shrink-0 h-8 w-8 rounded-full border-2"
            onClick={() => setIsOpen(false)}
            aria-label="Torna indietro"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <DialogTitle className="flex-1 text-base sm:text-lg truncate">{isClient ? 'Dettagli Intervento' : 'Modifica Intervento'}</DialogTitle>
        </DialogHeader>

        <ScrollArea className="flex-1 min-h-0 h-auto overflow-y-auto">
            <div className="p-4 sm:p-6">
                <Form {...form}>
                <form id="edit-intervention-form" onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                    
                    {isOperator && (
                        <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-center">
                            <Button type="button" onClick={handleWorkLogToggle} disabled={isProcessingGeo} className={cn(activeWorkLog ? 'bg-red-500 hover:bg-red-600' : 'bg-green-500 hover:bg-green-600', 'w-full')}>
                                {isProcessingGeo && <Loader className="mr-2 animate-spin" />}
                                {activeWorkLog ? <StopCircle className="mr-2"/> : <Play className="mr-2" />}
                                {activeWorkLog ? 'Termina Lavoro' : 'Avvia Lavoro'}
                            </Button>
                        </div>
                    )}

                    <FormField
                    control={form.control}
                    name="title"
                    render={({ field }) => (
                        <FormItem>
                        <FormLabel>Titolo</FormLabel>
                        <FormControl>
                            <Input placeholder="Es. Riparazione perdita..." disabled={isClient} {...field} />
                        </FormControl>
                        <FormMessage />
                        </FormItem>
                    )}
                    />
                    
                    <FormField
                        control={form.control}
                        name="type"
                        render={({ field }) => (
                            <FormItem>
                            <FormLabel>Tipo Intervento</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value} disabled={isClient}>
                                <FormControl>
                                <SelectTrigger>
                                    <SelectValue placeholder="Seleziona un tipo" />
                                </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                    <SelectItem value="standard">Standard</SelectItem>
                                    <SelectItem value="new_installation">Nuovo Impianto</SelectItem>
                                </SelectContent>
                            </Select>
                            <FormMessage />
                            </FormItem>
                        )}
                    />

                    <FormField
                        control={form.control}
                        name="clientId"
                        render={({ field }) => (
                            <FormItem>
                            <FormLabel>Cliente</FormLabel>
                            <div className="flex items-center gap-2">
                                <Select onValueChange={field.onChange} defaultValue={field.value} disabled={currentUser.role === 'Client'}>
                                    <FormControl>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Seleziona un cliente" />
                                    </SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                    {clients.map(client => (
                                        <SelectItem key={client.id} value={client.id}>{client.name}</SelectItem>
                                    ))}
                                    </SelectContent>
                                </Select>
                                {(currentUser.role === 'Admin' || currentUser.role === 'Creator') && (
                                     <Button type="button" variant="outline" size="icon" onClick={handleOpenClientEdit} title="Modifica dettagli cliente">
                                        <Pencil className="h-4 w-4" />
                                     </Button>
                                )}
                            </div>

                            {currentClient && (
                                <div className="mt-2 p-3 rounded-lg border bg-muted/40 space-y-2 text-xs">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-1.5 font-medium text-foreground min-w-0">
                                            <MapPin className="h-4 w-4 text-primary shrink-0" />
                                            <span className="truncate">{currentClient.address || 'Nessun indirizzo impostato per il cliente'}</span>
                                        </div>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={handleLocalizeClient}
                                            disabled={isLocalizingClient}
                                            className="h-7 px-2.5 text-xs font-semibold border-primary/40 text-primary hover:bg-primary/10"
                                        >
                                            {isLocalizingClient ? (
                                                <>
                                                    <Loader className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                                    Rilevamento...
                                                </>
                                            ) : (
                                                <>
                                                    <MapPin className="mr-1.5 h-3.5 w-3.5" />
                                                    Localizza
                                                </>
                                            )}
                                        </Button>
                                    </div>

                                    {currentClient.latitude && currentClient.longitude ? (
                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60">
                                            <span className="font-mono text-emerald-600 dark:text-emerald-400 font-medium">
                                                GPS: {currentClient.latitude.toFixed(6)}, {currentClient.longitude.toFixed(6)}
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                <Button asChild size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground">
                                                    <a
                                                        href={`https://www.google.com/maps?q=${currentClient.latitude},${currentClient.longitude}`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                    >
                                                        <ExternalLink className="mr-1 h-3 w-3" />
                                                        Apri Maps
                                                    </a>
                                                </Button>
                                                <Button asChild size="sm" className="h-6 px-2 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white">
                                                    <a
                                                        href={`https://www.google.com/maps/dir/?api=1&destination=${currentClient.latitude},${currentClient.longitude}`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                    >
                                                        <Navigation className="mr-1 h-3 w-3" />
                                                        Naviga
                                                    </a>
                                                </Button>
                                            </div>
                                        </div>
                                    ) : currentClient.address ? (
                                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60 text-muted-foreground">
                                            <span className="italic">Coordinate GPS non registrate</span>
                                            <Button asChild size="sm" variant="ghost" className="h-6 px-2 text-[11px]">
                                                <a
                                                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(currentClient.address)}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                >
                                                    <ExternalLink className="mr-1 h-3 w-3" />
                                                    Cerca su Maps
                                                </a>
                                            </Button>
                                        </div>
                                    ) : null}
                                </div>
                            )}

                            <FormMessage />
                            </FormItem>
                        )}
                        />

                    <FormField
                    control={form.control}
                    name="description"
                    render={({ field }) => (
                        <FormItem>
                        <FormLabel>Descrizione</FormLabel>
                        <FormControl>
                            <Textarea placeholder="Descrivi il problema in dettaglio..." disabled={isClient} {...field} />
                        </FormControl>
                        <FormMessage />
                        </FormItem>
                    )}
                    />
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <FormField
                        control={form.control}
                        name="status"
                        render={({ field }) => (
                            <FormItem>
                            <FormLabel>Stato</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value} disabled={isClient}>
                                <FormControl>
                                <SelectTrigger>
                                    <SelectValue placeholder="Seleziona uno stato" />
                                </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                    <SelectItem value="Nuovo">Nuovo</SelectItem>
                                    <SelectItem value="In corso">In corso</SelectItem>
                                    {(currentUser.role === 'Admin' || currentUser.role === 'Creator') && (
                                        <SelectItem value="Archiviato">Archiviato</SelectItem>
                                    )}
                                    <SelectItem value="Completato">Completato</SelectItem>
                                    {canSetInvoiceStatus && (
                                        <>
                                            <SelectItem value="Da Fatturare">Da Fatturare</SelectItem>
                                            <SelectItem value="Fatturato">Fatturato</SelectItem>
                                        </>
                                    )}
                                    <SelectItem value="Annullato">Annullato</SelectItem>
                                </SelectContent>
                            </Select>
                            <FormMessage />
                            </FormItem>
                        )}
                        />
                        <FormField
                        control={form.control}
                        name="priority"
                        render={({ field }) => (
                            <FormItem>
                            <FormLabel>Priorità</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value} disabled={isClient}>
                                <FormControl>
                                <SelectTrigger>
                                    <SelectValue placeholder="Seleziona una priorità" />
                                </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                <SelectItem value="Bassa">Bassa</SelectItem>
                                <SelectItem value="Media">Media</SelectItem>
                                <SelectItem value="Alta">Alta</SelectItem>
                                <SelectItem value="Critica">Critica</SelectItem>
                                </SelectContent>
                            </Select>
                            <FormMessage />
                            </FormItem>
                        )}
                        />
                         <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                            <FormField
                                control={form.control}
                                name="dueDate"
                                render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                    <FormLabel>Data Scadenza</FormLabel>
                                    <Popover>
                                        <PopoverTrigger asChild>
                                        <FormControl>
                                            <Button
                                            variant={"outline"}
                                            disabled={isClient}
                                            className={cn(
                                                "w-full justify-start text-left font-normal pl-3",
                                                !field.value && "text-muted-foreground"
                                            )}
                                            >
                                            <CalendarIcon className="mr-2 h-4 w-4" />
                                            {field.value ? (
                                                format(field.value, "dd/MM/yy", { locale: it })
                                            ) : (
                                                <span>Scegli data</span>
                                            )}
                                            </Button>
                                        </FormControl>
                                        </PopoverTrigger>
                                        <PopoverContent className="w-auto p-0" align="start">
                                            <div className="flex flex-col items-center">
                                                <Calendar
                                                    mode="single"
                                                    selected={field.value || undefined}
                                                    onSelect={field.onChange}
                                                    initialFocus
                                                    locale={it}
                                                />
                                                <Button
                                                    variant="ghost"
                                                    onClick={() => {
                                                        field.onChange(null);
                                                        form.setValue('dueTime', '');
                                                    }}
                                                    className="w-full text-destructive hover:text-destructive"
                                                >
                                                    <X className="mr-2 h-4 w-4" />
                                                    Rimuovi Data
                                                </Button>
                                            </div>
                                        </PopoverContent>
                                    </Popover>
                                    <FormMessage />
                                    </FormItem>
                            )}
                            />
                             <FormField
                                control={form.control}
                                name="dueTime"
                                render={({ field }) => (
                                    <FormItem className="flex flex-col">
                                    <FormLabel>Ora</FormLabel>
                                        <FormControl>
                                            <Input type="time" disabled={isClient} {...field} value={field.value || ''} />
                                        </FormControl>
                                    <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>
                    </div>

                    {(currentUser.role === 'Admin' || currentUser.role === 'Creator') && (
                        <FormField
                            control={form.control}
                            name="assignedOperatorIds"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Assegna a Operatori</FormLabel>
                                    <Popover>
                                        <PopoverTrigger asChild>
                                            <FormControl>
                                                <Button
                                                    variant="outline"
                                                    role="combobox"
                                                    className="w-full justify-between"
                                                >
                                                    <span className="truncate">
                                                        {field.value && field.value.length > 0
                                                        ? `${field.value.length} operatori selezionati`
                                                        : "Seleziona operatori..."}
                                                    </span>
                                                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                                </Button>
                                            </FormControl>
                                        </PopoverTrigger>
                                        <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
                                            <Command>
                                                <CommandInput placeholder="Cerca operatore..." />
                                                <CommandList>
                                                    <CommandEmpty>Nessun operatore trovato.</CommandEmpty>
                                                    <CommandGroup>
                                                        {operators.map((operator) => (
                                                            <CommandItem
                                                                key={operator.id}
                                                                onSelect={() => {
                                                                    const selected = field.value || [];
                                                                    const isSelected = selected.includes(operator.id);
                                                                    const newSelection = isSelected
                                                                        ? selected.filter((id) => id !== operator.id)
                                                                        : [...selected, operator.id];
                                                                    field.onChange(newSelection);
                                                                }}
                                                            >
                                                                <Checkbox
                                                                    className="mr-2"
                                                                    checked={field.value?.includes(operator.id)}
                                                                />
                                                                {operator.name}
                                                            </CommandItem>
                                                        ))}
                                                    </CommandGroup>
                                                </CommandList>
                                            </Command>
                                        </PopoverContent>
                                    </Popover>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                    )}

                    <Separator />
                    
                    <h4 className="text-sm font-medium">Log Lavoro e Dettagli Completamento</h4>
                     <div className="space-y-2">
                        {workLogs && workLogs.length > 0 ? (
                            workLogs.map(log => (
                                <div key={log.id} className="text-xs p-2 border rounded-md">
                                    <p><b>{log.operatorName}</b></p>
                                    <p>Inizio: {format(new Date(log.startTime), 'dd/MM/yy HH:mm', { locale: it })}</p>
                                    {log.endTime && <p>Fine: {format(new Date(log.endTime), 'dd/MM/yy HH:mm', { locale: it })}</p>}
                                    <div className="flex gap-4 mt-1">
                                        <a href={`https://www.google.com/maps?q=${log.startPosition.latitude},${log.startPosition.longitude}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-blue-500 hover:underline">
                                            <MapPin className="h-3 w-3" /> Pos. Inizio
                                        </a>
                                        {log.endPosition && (
                                            <a href={`https://www.google.com/maps?q=${log.endPosition.latitude},${log.endPosition.longitude}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-blue-500 hover:underline">
                                                <MapPin className="h-3 w-3" /> Pos. Fine
                                            </a>
                                        )}
                                    </div>
                                </div>
                            ))
                        ) : (
                             <p className="text-xs text-muted-foreground text-center py-2">Nessun log di lavoro registrato.</p>
                        )}
                     </div>

                     <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <FormField
                            control={form.control}
                            name="timeSpent"
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>Ore Totali Impiegate</FormLabel>
                                    <FormControl>
                                        <Input type="number" placeholder="Es. 8" {...field} value={field.value ?? ''} onChange={e => field.onChange(e.target.value === '' ? undefined : +e.target.value)} />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        {isAdmin && (
                            <FormField
                                control={form.control}
                                name="cost"
                                render={({ field }) => (
                                    <FormItem>
                                    <FormLabel>Costo Intervento (€)</FormLabel>
                                    <FormControl>
                                        <Input type="number" step="0.01" placeholder="0.00" {...field} value={field.value ?? ''} />
                                    </FormControl>
                                    <FormMessage />
                                    </FormItem>
                                )}
                            />
                        )}
                    </div>
                    <FormField
                        control={form.control}
                        name="materialsUsed"
                        render={({ field }) => (
                            <FormItem>
                                <FormLabel>Materiali Impiegati</FormLabel>
                                <FormControl>
                                    <Textarea placeholder="Elencare i materiali utilizzati..." {...field} value={field.value ?? ''} />
                                </FormControl>
                                <FormMessage />
                            </FormItem>
                        )}
                    />

                    {intervention.status !== 'Completato' && (
                        <div className="pt-4">
                            <Button type="button" variant="default" className="w-full bg-green-600 hover:bg-green-700 text-white" onClick={handleQuickComplete}>
                                <CheckCircle2 className="mr-2 h-5 w-5" />
                                Chiudi Intervento (Completato)
                            </Button>
                        </div>
                    )}
                    
                    <Separator />

                    <div className="space-y-4">
                      <h4 className="text-sm font-medium">Allegati</h4>
                       <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertTitle>Attenzione</AlertTitle>
                        <AlertDescription>
                           La dimensione totale degli allegati non deve superare 5MB per non rallentare l'applicazione.
                        </AlertDescription>
                      </Alert>
                       <div className="space-y-2">
                        {(attachments || []).map((att) => (
                           <div key={att.id} className="flex items-center justify-between p-2 border rounded-md">
                               <button type="button" onClick={() => handleViewAttachment(att)} className="flex items-center gap-2 text-sm hover:underline truncate">
                                    <AttachmentPreview att={att} />
                                    <span className="truncate">{att.name}</span>
                                </button>
                                <Button type="button" variant="ghost" size="icon" className="h-6 w-6" onClick={() => handleRemoveAttachment(att)}>
                                    <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                           </div>
                        ))}
                        {(!attachments || attachments.length === 0) && (
                            <p className="text-sm text-muted-foreground text-center py-2">Nessun allegato.</p>
                        )}
                       </div>
                       <div>
                          <input type="file" ref={fileInputRef} onChange={handleFileChange} multiple className="hidden" disabled={isUploading} />
                          <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()} disabled={isUploading}>
                              <UploadCloud className="mr-2" />
                              {isUploading ? 'Caricamento...' : 'Aggiungi File'}
                          </Button>
                       </div>
                    </div>
                    
                    <Separator />

                    <div className="space-y-4">
                        <h4 className="text-sm font-medium">Aggiornamenti Intervento</h4>
                         <FormField
                            control={form.control}
                            name="newUpdate"
                            render={({ field }) => (
                                <FormItem>
                                <FormLabel>Aggiungi nuovo aggiornamento</FormLabel>
                                <FormControl>
                                    <Textarea placeholder="Scrivi un aggiornamento..." {...field} />
                                </FormControl>
                                <FormMessage />
                                </FormItem>
                            )}
                        />
                        
                        {showNotifyClient && (
                            <FormField
                                control={form.control}
                                name="notifyClient"
                                render={({ field }) => (
                                    <FormItem className="flex flex-row items-center space-x-3 space-y-0 rounded-md border p-4">
                                         <FormControl>
                                            <Checkbox
                                                checked={field.value}
                                                onCheckedChange={field.onChange}
                                            />
                                        </FormControl>
                                        <div className="space-y-1 leading-none">
                                            <FormLabel>
                                                Notifica il cliente via email
                                            </FormLabel>
                                            <FormMessage />
                                        </div>
                                    </FormItem>
                                )}
                            />
                        )}


                        <div className="space-y-4 max-h-48 overflow-y-auto pr-2">
                            {intervention.updates && intervention.updates.length > 0 ? (
                                intervention.updates.map((update, index) => (
                                    <div key={index} className="flex items-start gap-3 text-sm">
                                        <MessageSquarePlus className="w-4 h-4 mt-1 text-muted-foreground" />
                                        <div className="flex-1">
                                            <p className="text-muted-foreground">
                                                <span className="font-semibold">{update.userName}</span>
                                                {' - '}
                                                {formatDistanceToNow(new Date(update.date), { addSuffix: true, locale: it })}
                                            </p>
                                            <p>{update.description}</p>
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <p className="text-sm text-muted-foreground text-center py-4">Nessun aggiornamento.</p>
                            )}
                        </div>
                    </div>


                </form>
                </Form>
            </div>
        </ScrollArea>

        <DialogFooter className="flex flex-col-reverse sm:flex-row p-4 sm:p-6 gap-2 border-t shrink-0 bg-background justify-between">
            <div className="flex gap-2">
                <DialogClose asChild>
                    <Button variant="outline">{isClient ? 'Chiudi' : 'Annulla'}</Button>
                </DialogClose>
                {isAdmin && (
                    <Button variant="secondary" onClick={handleQuickArchive} disabled={isArchiving}>
                        {isArchiving ? <Loader className="mr-2 animate-spin" /> : <Archive className="mr-2" />}
                        Archivia
                    </Button>
                )}
            </div>
            {!isClient && (
                <Button type="submit" form="edit-intervention-form">Salva modifiche</Button>
            )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
     <EditUserForm
        user={selectedClient}
        onUserUpdated={onClientUpdated}
        isOpen={isClientEditOpen}
        setIsOpen={setIsClientEditOpen}
    />
    
    <AlertDialog open={isCompleteConfirmOpen} onOpenChange={setIsCompleteConfirmOpen}>
        <AlertDialogContent>
            <AlertDialogHeader>
                <AlertDialogTitle>Conferma Completamento</AlertDialogTitle>
                <AlertDialogDescription>
                    Vuoi salvare l'intervento come <b>Completato</b> senza inserire ore e materiali?
                </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
                <AlertDialogCancel>Annulla</AlertDialogCancel>
                <AlertDialogAction onClick={onConfirmCompleteWithoutDetails} className="bg-green-600 hover:bg-green-700">
                    Sì, Completa
                </AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
    </AlertDialog>

    {attachmentToView && (
      <Dialog open={!!attachmentToView} onOpenChange={(open) => {
        if (!open) {
          setAttachmentToView(null);
          setAttachmentDataUri(null);
        }
      }}>
        <DialogContent className="max-w-3xl">
            <DialogHeader>
                <DialogTitle>{attachmentToView.name}</DialogTitle>
                <DialogDescription>
                    Caricato da {attachmentToView.uploadedBy} il {format(new Date(attachmentToView.uploadedAt), 'dd/MM/yyyy HH:mm')}
                </DialogDescription>
            </DialogHeader>
            <div className="mt-4 max-h-[70vh] overflow-auto flex items-center justify-center">
                 {isFetchingAttachment ? (
                    <Loader className="h-8 w-8 animate-spin" />
                ) : attachmentDataUri ? (
                    attachmentToView.type.startsWith('image/') ? (
                        <Image src={attachmentDataUri} alt={attachmentToView.name} width={800} height={600} className="w-full h-auto object-contain" />
                    ) : attachmentToView.type === 'application/pdf' ? (
                        <div className="flex flex-col items-center justify-center text-center p-8 bg-muted rounded-md">
                            <FileText className="w-16 h-16 text-muted-foreground" />
                            <p className="mt-4 font-semibold">Anteprima PDF non disponibile</p>
                            <p className="text-sm text-muted-foreground">La visualizzazione dei PDF è stata bloccata dal browser per motivi di sicurezza.</p>
                             <Button asChild className="mt-6">
                                <a href={attachmentDataUri} download={attachmentToView.name}>
                                    <Download className="mr-2" />
                                    Scarica {attachmentToView.name}
                                </a>
                            </Button>
                        </div>
                    ) : (
                        <div className="flex flex-col items-center justify-center text-center p-8 bg-muted rounded-md">
                            <FileIcon className="w-16 h-16 text-muted-foreground" />
                            <p className="mt-4 font-semibold">Anteprima non disponibile</p>
                            <p className="text-sm text-muted-foreground">Il file non può essere visualizzato direttamente nel browser.</p>
                            <Button asChild className="mt-6">
                                <a href={attachmentDataUri} download={attachmentToView.name}>
                                    <Download className="mr-2" />
                                    Scarica {attachmentToView.name}
                                </a>
                            </Button>
                        </div>
                    )
                ) : (
                    <p className="text-destructive">Impossibile caricare l'allegato.</p>
                )}
            </div>
        </DialogContent>
      </Dialog>
    )}
    </>
  );
}
